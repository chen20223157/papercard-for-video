package main

import (
	"bufio"
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"math"
	"mime/multipart"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

const (
	maxUploadSize     = 1024 << 20
	chunkDurationSec  = 900
	chunkOverlapSec   = 8
	defaultServerPort = "8080"
	itemManifestName  = "item.json"
)

type audioTrack struct {
	Index       int    `json:"index"`
	StreamIndex int    `json:"streamIndex"`
	Label       string `json:"label"`
	Codec       string `json:"codec"`
	Language    string `json:"language"`
	Channels    int    `json:"channels"`
	SampleRate  string `json:"sampleRate"`
	IsDefault   bool   `json:"isDefault"`
	DisplayName string `json:"displayName"`
}

type itemRecord struct {
	ID               string       `json:"id"`
	FileName         string       `json:"fileName"`
	MediaURL         string       `json:"mediaUrl"`
	AudioURL         string       `json:"audioUrl"`
	Transcript       string       `json:"transcript"`
	Markdown         string       `json:"markdown"`
	Tags             []string     `json:"tags"`
	DurationSec      float64      `json:"durationSec"`
	AudioTracks      []audioTrack `json:"audioTracks"`
	SelectedTrack    int          `json:"selectedTrack"`
	ChunkCount       int          `json:"chunkCount"`
	ChunkDurationSec int          `json:"chunkDurationSec"`
	ChunkOverlapSec  int          `json:"chunkOverlapSec"`
	CreatedAt        time.Time    `json:"createdAt"`
	UpdatedAt        time.Time    `json:"updatedAt"`
}

type processResponse = itemRecord

type apiError struct {
	Error string `json:"error"`
}

type aiConnectivityResponse struct {
	OK         bool   `json:"ok"`
	Message    string `json:"message"`
	Endpoint   string `json:"endpoint"`
	StatusCode int    `json:"statusCode,omitempty"`
	Detail     string `json:"detail,omitempty"`
}

type aiConfig struct {
	BaseURL          string `json:"baseUrl"`
	APIKey           string `json:"apiKey"`
	Model            string `json:"model"`
	Language         string `json:"language"`
	TranscriptPrompt string `json:"transcriptPrompt"`
	MarkdownPrompt   string `json:"markdownPrompt"`
}

type documentUpdateRequest struct {
	Transcript string   `json:"transcript"`
	Markdown   string   `json:"markdown"`
	Tags       []string `json:"tags"`
}

type tagsUpdateRequest struct {
	Tags []string `json:"tags"`
}

type trackUpdateRequest struct {
	TrackIndex int `json:"trackIndex"`
}

type markdownRequest struct {
	Config     aiConfig `json:"config"`
	Transcript string   `json:"transcript"`
	Tags       []string `json:"tags"`
}

type streamEvent struct {
	Type       string      `json:"type"`
	Message    string      `json:"message,omitempty"`
	Delta      string      `json:"delta,omitempty"`
	Chunk      int         `json:"chunk,omitempty"`
	ChunkCount int         `json:"chunkCount,omitempty"`
	Item       *itemRecord `json:"item,omitempty"`
}

type ffprobeStreams struct {
	Streams []struct {
		Index      int    `json:"index"`
		CodecType  string `json:"codec_type"`
		CodecName  string `json:"codec_name"`
		Channels   int    `json:"channels"`
		SampleRate string `json:"sample_rate"`
		Tags       struct {
			Language string `json:"language"`
			Title    string `json:"title"`
		} `json:"tags"`
		Disposition struct {
			Default int `json:"default"`
		} `json:"disposition"`
	} `json:"streams"`
}

func main() {
	mux := http.NewServeMux()

	port := envOrDefault("PORT", defaultServerPort)
	addr := ":" + port

	mux.HandleFunc("/api/health", withCORS(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "address": addr})
	})))
	mux.HandleFunc("/api/ai-connectivity-test", withCORS(http.HandlerFunc(handleAIConnectivityTest)))
	mux.HandleFunc("/api/process", withCORS(http.HandlerFunc(handleProcess)))
	mux.HandleFunc("/api/items/", withCORS(http.HandlerFunc(handleItemsAPI)))
	mux.Handle("/files/", withCORS(http.StripPrefix("/files/", http.FileServer(http.Dir(filepath.Join("data", "items"))))))
	mux.Handle("/", staticHandler("out"))

	log.Printf("Go server listening on %s", addr)
	if err := http.ListenAndServe(addr, logRequests(mux)); err != nil {
		log.Fatal(err)
	}
}

func handleProcess(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, maxUploadSize)
	if err := r.ParseMultipartForm(maxUploadSize); err != nil {
		writeError(w, http.StatusBadRequest, "invalid multipart form")
		return
	}

	file, header, err := r.FormFile("file")
	if err != nil {
		writeError(w, http.StatusBadRequest, "missing file field")
		return
	}
	defer file.Close()

	log.Printf("upload start: file=%q size=%d type=%q", header.Filename, header.Size, header.Header.Get("Content-Type"))

	if !isMediaFile(header) {
		log.Printf("upload rejected: file=%q type=%q", header.Filename, header.Header.Get("Content-Type"))
		writeError(w, http.StatusBadRequest, "only audio or video files are supported")
		return
	}

	itemID := strconv.FormatInt(time.Now().UnixNano(), 36)
	itemDir := filepath.Join("data", "items", itemID)
	if err := os.MkdirAll(itemDir, 0o755); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to create item directory")
		return
	}

	sourceName := sanitizeFileName(header.Filename)
	sourcePath := filepath.Join(itemDir, sourceName)
	dst, err := os.Create(sourcePath)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to create source file")
		return
	}
	if _, err := io.Copy(dst, file); err != nil {
		_ = dst.Close()
		writeError(w, http.StatusInternalServerError, "failed to save upload")
		return
	}
	_ = dst.Close()

	tracks, err := detectAudioTracks(sourcePath)
	if err != nil {
		log.Printf("upload inspect tracks failed: item=%s err=%v", itemID, err)
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	selectedTrack := chooseDefaultTrack(tracks)

	audioName, audioPath, err := extractAudio(itemDir, sourcePath, selectedTrack)
	if err != nil {
		log.Printf("upload extract audio failed: item=%s track=%d err=%v", itemID, selectedTrack, err)
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	duration, _ := probeDuration(audioPath)
	now := time.Now()
	item := itemRecord{
		ID:               itemID,
		FileName:         sourceName,
		MediaURL:         fileURL(itemID, sourceName),
		AudioURL:         fileURL(itemID, audioName),
		Tags:             []string{},
		DurationSec:      duration,
		AudioTracks:      tracks,
		SelectedTrack:    selectedTrack,
		ChunkCount:       estimateChunkCount(duration, chunkDurationSec, chunkOverlapSec),
		ChunkDurationSec: chunkDurationSec,
		ChunkOverlapSec:  chunkOverlapSec,
		CreatedAt:        now,
		UpdatedAt:        now,
	}

	if err := saveItem(item); err != nil {
		log.Printf("upload persist failed: item=%s err=%v", itemID, err)
		writeError(w, http.StatusInternalServerError, "failed to persist item")
		return
	}

	log.Printf("upload complete: item=%s file=%q duration=%.1fs tracks=%d chunks=%d", itemID, sourceName, duration, len(tracks), item.ChunkCount)

	writeJSON(w, http.StatusOK, processResponse(item))
}

func handleItemsAPI(w http.ResponseWriter, r *http.Request) {
	path := strings.Trim(strings.TrimPrefix(r.URL.Path, "/api/items/"), "/")
	if path == "" {
		writeError(w, http.StatusNotFound, "item not found")
		return
	}

	parts := strings.Split(path, "/")
	itemID := parts[0]

	switch {
	case len(parts) == 1 && r.Method == http.MethodGet:
		item, err := loadItem(itemID)
		if err != nil {
			writeError(w, http.StatusNotFound, "item not found")
			return
		}
		writeJSON(w, http.StatusOK, item)
	case len(parts) == 2 && parts[1] == "audio-track" && r.Method == http.MethodPut:
		handleTrackUpdate(w, r, itemID)
	case len(parts) == 2 && parts[1] == "ai-transcribe-stream" && r.Method == http.MethodPost:
		handleAITranscribeStream(w, r, itemID)
	case len(parts) == 2 && parts[1] == "ai-markdown-stream" && r.Method == http.MethodPost:
		handleAIMarkdownStream(w, r, itemID)
	case len(parts) == 2 && parts[1] == "tags" && r.Method == http.MethodPut:
		handleTagsUpdate(w, r, itemID)
	case len(parts) == 2 && parts[1] == "document" && r.Method == http.MethodPut:
		handleDocumentUpdate(w, r, itemID)
	case len(parts) == 2 && parts[1] == "export" && r.Method == http.MethodGet:
		handleExport(w, r, itemID)
	default:
		writeError(w, http.StatusNotFound, "endpoint not found")
	}
}

func handleAIConnectivityTest(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}

	var req struct {
		Config aiConfig `json:"config"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	if strings.TrimSpace(req.Config.BaseURL) == "" || strings.TrimSpace(req.Config.APIKey) == "" || strings.TrimSpace(req.Config.Model) == "" {
		writeError(w, http.StatusBadRequest, "base URL, API key, and model are required")
		return
	}

	result, err := testAIConnectivity(req.Config)
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, result)
}

func testAIConnectivity(cfg aiConfig) (aiConnectivityResponse, error) {
	endpoints := []string{}
	appendCandidates := func(path string) error {
		candidates, err := endpointCandidates(cfg.BaseURL, path)
		if err != nil {
			return err
		}
		for _, candidate := range candidates {
			if !containsString(endpoints, candidate) {
				endpoints = append(endpoints, candidate)
			}
		}
		return nil
	}

	if err := appendCandidates("audio/transcriptions"); err != nil {
		return aiConnectivityResponse{}, err
	}
	if err := appendCandidates("chat/completions"); err != nil {
		return aiConnectivityResponse{}, err
	}
	trimmedBase := strings.TrimSpace(cfg.BaseURL)
	if trimmedBase != "" && !containsString(endpoints, trimmedBase) {
		endpoints = append([]string{trimmedBase}, endpoints...)
	}

	client := &http.Client{Timeout: 12 * time.Second}
	var lastNetworkErr error
	for _, endpoint := range endpoints {
		result, err := probeEndpoint(client, endpoint, strings.TrimSpace(cfg.APIKey))
		if err != nil {
			log.Printf("ai connectivity network error: endpoint=%q err=%v", endpoint, err)
			lastNetworkErr = err
			continue
		}
		log.Printf("ai connectivity result: endpoint=%q status=%d detail=%q", result.Endpoint, result.StatusCode, result.Detail)
		return result, nil
	}

	if lastNetworkErr != nil {
		return aiConnectivityResponse{}, fmt.Errorf("AI ?????: %v", lastNetworkErr)
	}
	return aiConnectivityResponse{}, errors.New("AI ?????")
}

func probeEndpoint(client *http.Client, endpoint string, apiKey string) (aiConnectivityResponse, error) {
	req, err := http.NewRequest(http.MethodOptions, endpoint, nil)
	if err != nil {
		return aiConnectivityResponse{}, err
	}
	if apiKey != "" {
		req.Header.Set("Authorization", "Bearer "+apiKey)
	}
	resp, err := client.Do(req)
	if err != nil {
		return aiConnectivityResponse{}, err
	}
	defer resp.Body.Close()

	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 1024))
	detail := strings.TrimSpace(parseAPIError(raw))
	if detail == "empty error response" {
		detail = strings.TrimSpace(string(raw))
	}
	message := connectivityMessage(resp.StatusCode)
	return aiConnectivityResponse{
		OK:         resp.StatusCode < http.StatusInternalServerError,
		Message:    message,
		Endpoint:   endpoint,
		StatusCode: resp.StatusCode,
		Detail:     detail,
	}, nil
}

func connectivityMessage(statusCode int) string {
	switch {
	case statusCode >= 200 && statusCode < 300:
		return "AI ??????"
	case statusCode == http.StatusUnauthorized || statusCode == http.StatusForbidden:
		return "AI ??????????"
	case statusCode == http.StatusNotFound:
		return "AI ???????????"
	case statusCode == http.StatusMethodNotAllowed:
		return "AI ??????????"
	case statusCode >= 400 && statusCode < 500:
		return "AI ?????????????????"
	default:
		return "AI ??????????????"
	}
}

func handleTrackUpdate(w http.ResponseWriter, r *http.Request, itemID string) {
	item, err := loadItem(itemID)
	if err != nil {
		writeError(w, http.StatusNotFound, "item not found")
		return
	}

	var req trackUpdateRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}

	sourcePath := filepath.Join("data", "items", itemID, item.FileName)
	audioName, audioPath, err := extractAudio(filepath.Join("data", "items", itemID), sourcePath, req.TrackIndex)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	duration, _ := probeDuration(audioPath)
	item.AudioURL = fileURL(itemID, audioName)
	item.SelectedTrack = req.TrackIndex
	item.DurationSec = duration
	item.ChunkCount = estimateChunkCount(duration, chunkDurationSec, chunkOverlapSec)
	item.Transcript = ""
	item.Markdown = ""
	item.UpdatedAt = time.Now()

	if err := saveItem(item); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to update track")
		return
	}

	writeJSON(w, http.StatusOK, item)
}

func handleAITranscribeStream(w http.ResponseWriter, r *http.Request, itemID string) {
	item, err := loadItem(itemID)
	if err != nil {
		writeError(w, http.StatusNotFound, "item not found")
		return
	}

	var req struct {
		Config aiConfig `json:"config"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	if strings.TrimSpace(req.Config.BaseURL) == "" || strings.TrimSpace(req.Config.APIKey) == "" || strings.TrimSpace(req.Config.Model) == "" {
		writeError(w, http.StatusBadRequest, "base URL, API key, and model are required")
		return
	}

	log.Printf("transcribe start: item=%s file=%q audio=%q model=%q language=%q base=%q", itemID, item.FileName, item.AudioURL, req.Config.Model, req.Config.Language, strings.TrimSpace(req.Config.BaseURL))

	flusher, ok := w.(http.Flusher)
	if !ok {
		writeError(w, http.StatusInternalServerError, "streaming unsupported")
		return
	}

	w.Header().Set("Content-Type", "application/x-ndjson; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache")

	encoder := json.NewEncoder(w)
	emit := func(event streamEvent) bool {
		if err := encoder.Encode(event); err != nil {
			return false
		}
		flusher.Flush()
		return true
	}

	audioPath := filepath.Join("data", "items", itemID, filepath.Base(item.AudioURL))
	chunkDuration, chunkOverlap := transcriptionChunkConfig(req.Config)
	chunks, err := buildChunks(audioPath, filepath.Join("data", "items", itemID, "chunks"), chunkDuration, chunkOverlap)
	if err != nil {
		log.Printf("transcribe build chunks failed: item=%s err=%v", itemID, err)
		emit(streamEvent{Type: "error", Message: err.Error()})
		return
	}
	if len(chunks) == 0 {
		chunks = []string{audioPath}
	}

	log.Printf("transcribe chunks ready: item=%s chunks=%d", itemID, len(chunks))

	mergedTranscript := ""
	for idx, chunkPath := range chunks {
		log.Printf("transcribe chunk start: item=%s chunk=%d/%d path=%q", itemID, idx+1, len(chunks), filepath.Base(chunkPath))
		if !emit(streamEvent{Type: "status", Message: fmt.Sprintf("正在转写第 %d / %d 段", idx+1, len(chunks)), Chunk: idx + 1, ChunkCount: len(chunks)}) {
			return
		}

		text, err := transcribeChunk(req.Config, chunkPath)
		if err != nil {
			log.Printf("transcribe chunk failed: item=%s chunk=%d/%d err=%v", itemID, idx+1, len(chunks), err)
			emit(streamEvent{Type: "error", Message: err.Error()})
			return
		}

		normalized := strings.TrimSpace(text)
		if normalized != "" {
			nextMerged, delta := appendTranscriptChunk(mergedTranscript, normalized)
			if strings.TrimSpace(delta) == "" {
				log.Printf("transcribe chunk skipped after dedupe: item=%s chunk=%d/%d", itemID, idx+1, len(chunks))
				continue
			}
			mergedTranscript = nextMerged
			log.Printf("transcribe chunk complete: item=%s chunk=%d/%d chars=%d merged=%d", itemID, idx+1, len(chunks), len(normalized), len(mergedTranscript))
			if !emit(streamEvent{Type: "transcript-delta", Delta: delta, Chunk: idx + 1, ChunkCount: len(chunks)}) {
				return
			}
		}
	}

	item.Transcript = strings.TrimSpace(mergedTranscript)
	item.UpdatedAt = time.Now()
	item.ChunkCount = len(chunks)
	item.ChunkDurationSec = chunkDuration
	item.ChunkOverlapSec = chunkOverlap
	if item.Markdown == "" {
		item.Markdown = defaultMarkdown(item)
	}
	if err := saveItem(item); err != nil {
		log.Printf("transcribe persist failed: item=%s err=%v", itemID, err)
		emit(streamEvent{Type: "error", Message: "failed to save transcript"})
		return
	}

	log.Printf("transcribe complete: item=%s chunks=%d transcript_chars=%d", itemID, len(chunks), len(item.Transcript))
	_ = emit(streamEvent{Type: "complete", Item: &item})
}

func handleAIMarkdownStream(w http.ResponseWriter, r *http.Request, itemID string) {
	item, err := loadItem(itemID)
	if err != nil {
		writeError(w, http.StatusNotFound, "item not found")
		return
	}

	var req markdownRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	if strings.TrimSpace(req.Config.BaseURL) == "" || strings.TrimSpace(req.Config.APIKey) == "" || strings.TrimSpace(req.Config.Model) == "" {
		writeError(w, http.StatusBadRequest, "base URL, API key, and model are required")
		return
	}
	transcript := strings.TrimSpace(req.Transcript)
	if transcript == "" {
		transcript = strings.TrimSpace(item.Transcript)
	}
	if transcript == "" {
		writeError(w, http.StatusBadRequest, "transcript is required")
		return
	}

	log.Printf("markdown start: item=%s file=%q model=%q tags=%d base=%q transcript_chars=%d", itemID, item.FileName, req.Config.Model, len(req.Tags), strings.TrimSpace(req.Config.BaseURL), len(transcript))

	flusher, ok := w.(http.Flusher)
	if !ok {
		writeError(w, http.StatusInternalServerError, "streaming unsupported")
		return
	}

	w.Header().Set("Content-Type", "application/x-ndjson; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache")

	encoder := json.NewEncoder(w)
	emit := func(event streamEvent) bool {
		if err := encoder.Encode(event); err != nil {
			return false
		}
		flusher.Flush()
		return true
	}

	_ = emit(streamEvent{Type: "status", Message: "姝ｅ湪鐢熸垚 Markdown"})

	markdown, err := generateMarkdown(req.Config, transcript, req.Tags)
	if err != nil {
		log.Printf("markdown failed: item=%s err=%v", itemID, err)
		emit(streamEvent{Type: "error", Message: err.Error()})
		return
	}

	builder := strings.Builder{}
	for _, part := range chunkText(markdown, 600) {
		builder.WriteString(part)
		if !emit(streamEvent{Type: "markdown-delta", Delta: part}) {
			return
		}
	}

	item.Transcript = transcript
	item.Markdown = builder.String()
	item.Tags = normalizeTags(req.Tags)
	item.UpdatedAt = time.Now()
	if err := saveItem(item); err != nil {
		log.Printf("markdown persist failed: item=%s err=%v", itemID, err)
		emit(streamEvent{Type: "error", Message: "failed to save markdown"})
		return
	}

	log.Printf("markdown complete: item=%s markdown_chars=%d", itemID, len(item.Markdown))
	_ = emit(streamEvent{Type: "complete", Item: &item})
}

func handleTagsUpdate(w http.ResponseWriter, r *http.Request, itemID string) {
	item, err := loadItem(itemID)
	if err != nil {
		writeError(w, http.StatusNotFound, "item not found")
		return
	}

	var req tagsUpdateRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}

	item.Tags = normalizeTags(req.Tags)
	item.UpdatedAt = time.Now()
	if err := saveItem(item); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to save tags")
		return
	}

	writeJSON(w, http.StatusOK, item)
}

func handleDocumentUpdate(w http.ResponseWriter, r *http.Request, itemID string) {
	item, err := loadItem(itemID)
	if err != nil {
		writeError(w, http.StatusNotFound, "item not found")
		return
	}

	var req documentUpdateRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}

	item.Transcript = strings.TrimSpace(req.Transcript)
	item.Markdown = strings.TrimSpace(req.Markdown)
	item.Tags = normalizeTags(req.Tags)
	item.UpdatedAt = time.Now()
	if err := saveItem(item); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to save document")
		return
	}

	writeJSON(w, http.StatusOK, item)
}

func handleExport(w http.ResponseWriter, r *http.Request, itemID string) {
	item, err := loadItem(itemID)
	if err != nil {
		writeError(w, http.StatusNotFound, "item not found")
		return
	}

	format := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("format")))
	switch format {
	case "json":
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=%q", itemID+".json"))
		_ = json.NewEncoder(w).Encode(item)
	case "markdown", "md", "":
		content := item.Markdown
		if strings.TrimSpace(content) == "" {
			content = defaultMarkdown(item)
		}
		w.Header().Set("Content-Type", "text/markdown; charset=utf-8")
		w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=%q", itemID+".md"))
		_, _ = w.Write([]byte(content))
	default:
		writeError(w, http.StatusBadRequest, "unsupported export format")
	}
}

func detectAudioTracks(sourcePath string) ([]audioTrack, error) {
	if !commandAvailable("ffprobe") {
		return []audioTrack{{Index: 0, StreamIndex: 0, DisplayName: "Track 1"}}, nil
	}

	cmd := exec.Command("ffprobe", "-v", "error", "-show_streams", "-select_streams", "a", "-of", "json", sourcePath)
	output, err := cmd.Output()
	if err != nil {
		return nil, fmt.Errorf("failed to inspect audio tracks")
	}

	var probe ffprobeStreams
	if err := json.Unmarshal(output, &probe); err != nil {
		return nil, fmt.Errorf("failed to parse audio tracks")
	}

	tracks := make([]audioTrack, 0, len(probe.Streams))
	for order, stream := range probe.Streams {
		track := audioTrack{
			Index:       order,
			StreamIndex: stream.Index,
			Label:       strings.TrimSpace(stream.Tags.Title),
			Codec:       strings.TrimSpace(stream.CodecName),
			Language:    strings.TrimSpace(stream.Tags.Language),
			Channels:    stream.Channels,
			SampleRate:  strings.TrimSpace(stream.SampleRate),
			IsDefault:   stream.Disposition.Default == 1,
			DisplayName: buildTrackDisplayName(order, stream.Tags.Title, stream.Tags.Language, stream.CodecName, stream.Channels, stream.Disposition.Default == 1),
		}
		tracks = append(tracks, track)
	}

	if len(tracks) == 0 {
		tracks = append(tracks, audioTrack{Index: 0, StreamIndex: 0, DisplayName: "Track 1"})
	}
	return tracks, nil
}

func buildTrackDisplayName(index int, title, language, codec string, channels int, isDefault bool) string {
	parts := []string{fmt.Sprintf("Track %d", index+1)}
	if title = strings.TrimSpace(title); title != "" {
		parts = append(parts, title)
	}
	if language = strings.TrimSpace(language); language != "" {
		parts = append(parts, strings.ToUpper(language))
	}
	if codec = strings.TrimSpace(codec); codec != "" {
		parts = append(parts, codec)
	}
	if channels > 0 {
		parts = append(parts, fmt.Sprintf("%dch", channels))
	}
	if isDefault {
		parts = append(parts, "default")
	}
	return strings.Join(parts, " | ")
}

func chooseDefaultTrack(tracks []audioTrack) int {
	for _, track := range tracks {
		if track.IsDefault {
			return track.Index
		}
	}
	if len(tracks) == 0 {
		return 0
	}
	return tracks[0].Index
}

func findTrackByOrder(tracks []audioTrack, order int) (audioTrack, bool) {
	for _, track := range tracks {
		if track.Index == order {
			return track, true
		}
	}
	return audioTrack{}, false
}

func extractAudio(itemDir, sourcePath string, trackOrder int) (string, string, error) {
	sourceExt := strings.ToLower(filepath.Ext(sourcePath))
	if isAudioExtension(sourceExt) && !commandAvailable("ffmpeg") {
		return filepath.Base(sourcePath), sourcePath, nil
	}

	tracks, err := detectAudioTracks(sourcePath)
	if err != nil {
		return "", "", err
	}
	track, ok := findTrackByOrder(tracks, trackOrder)
	if !ok {
		return "", "", fmt.Errorf("audio track %d not found", trackOrder+1)
	}

	audioName := fmt.Sprintf("audio-track-%d.mp3", trackOrder)
	audioPath := filepath.Join(itemDir, audioName)
	if !commandAvailable("ffmpeg") {
		return "", "", errors.New("ffmpeg is required to extract audio from uploaded media")
	}

	cmd := exec.Command(
		"ffmpeg",
		"-hide_banner", "-loglevel", "error", "-y",
		"-i", sourcePath,
		"-map", fmt.Sprintf("0:%d", track.StreamIndex),
		"-vn",
		"-ac", "1",
		"-ar", "16000",
		"-c:a", "libmp3lame",
		audioPath,
	)
	if output, err := cmd.CombinedOutput(); err != nil {
		return "", "", fmt.Errorf("failed to extract audio track %d: %s", trackOrder+1, strings.TrimSpace(string(output)))
	}
	return audioName, audioPath, nil
}

func buildChunks(audioPath, chunkDir string, maxDurationSec int, overlapSec int) ([]string, error) {
	duration, err := probeDuration(audioPath)
	if err != nil || duration <= float64(maxDurationSec) || !commandAvailable("ffmpeg") {
		if err != nil {
			log.Printf("chunk probe fallback: audio=%q err=%v", filepath.Base(audioPath), err)
		}
		return []string{audioPath}, nil
	}

	if err := os.RemoveAll(chunkDir); err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	if err := os.MkdirAll(chunkDir, 0o755); err != nil {
		return nil, err
	}

	stepSec := maxDurationSec - overlapSec
	if stepSec <= 0 {
		stepSec = maxDurationSec
	}

	chunks := make([]string, 0, estimateChunkCount(duration, maxDurationSec, overlapSec))
	for start := 0.0; start < duration; start += float64(stepSec) {
		chunkIndex := len(chunks)
		chunkPath := filepath.Join(chunkDir, fmt.Sprintf("chunk-%03d.mp3", chunkIndex))
		length := math.Min(float64(maxDurationSec), duration-start)
		cmd := exec.Command(
			"ffmpeg",
			"-hide_banner", "-loglevel", "error", "-y",
			"-ss", strconv.FormatFloat(start, 'f', 3, 64),
			"-t", strconv.FormatFloat(length, 'f', 3, 64),
			"-i", audioPath,
			"-ac", "1",
			"-ar", "16000",
			"-c:a", "libmp3lame",
			chunkPath,
		)
		if output, err := cmd.CombinedOutput(); err != nil {
			log.Printf("segment fallback: %v %s", err, strings.TrimSpace(string(output)))
			return []string{audioPath}, nil
		}
		chunks = append(chunks, chunkPath)
		if start+float64(maxDurationSec) >= duration {
			break
		}
	}

	if len(chunks) == 0 {
		return []string{audioPath}, nil
	}
	log.Printf("chunk build complete: audio=%q duration=%.1fs chunks=%d chunk_duration=%ds overlap=%ds", filepath.Base(audioPath), duration, len(chunks), maxDurationSec, overlapSec)
	return chunks, nil
}

func estimateChunkCount(duration float64, maxDurationSec int, overlapSec int) int {
	if duration <= 0 {
		return 1
	}
	stepSec := maxDurationSec - overlapSec
	if stepSec <= 0 {
		stepSec = maxDurationSec
	}
	return int(math.Ceil(math.Max(duration-float64(overlapSec), 0) / float64(stepSec)))
}

func transcriptionChunkConfig(cfg aiConfig) (int, int) {
	base := strings.ToLower(strings.TrimSpace(cfg.BaseURL))
	model := strings.ToLower(strings.TrimSpace(cfg.Model))
	if strings.Contains(base, "bigmodel.cn") || strings.Contains(model, "glm-asr") {
		return 30, 2
	}
	return chunkDurationSec, chunkOverlapSec
}

func transcribeChunk(cfg aiConfig, chunkPath string) (string, error) {
	body := &bytes.Buffer{}
	writer := multipart.NewWriter(body)

	_ = writer.WriteField("model", strings.TrimSpace(cfg.Model))
	if prompt := strings.TrimSpace(cfg.TranscriptPrompt); prompt != "" {
		_ = writer.WriteField("prompt", prompt)
	}
	if language := strings.TrimSpace(cfg.Language); language != "" {
		_ = writer.WriteField("language", language)
	}
	_ = writer.WriteField("response_format", "json")

	part, err := writer.CreateFormFile("file", filepath.Base(chunkPath))
	if err != nil {
		return "", err
	}

	file, err := os.Open(chunkPath)
	if err != nil {
		return "", err
	}
	defer file.Close()

	if _, err := io.Copy(part, file); err != nil {
		return "", err
	}
	_ = writer.Close()

	endpoints, err := endpointCandidates(cfg.BaseURL, "audio/transcriptions")
	if err != nil {
		return "", err
	}

	var lastErr error
	for index, endpoint := range endpoints {
		log.Printf("transcribe request: endpoint=%q model=%q chunk=%q", endpoint, strings.TrimSpace(cfg.Model), filepath.Base(chunkPath))

		req, err := http.NewRequest(http.MethodPost, endpoint, bytes.NewReader(body.Bytes()))
		if err != nil {
			return "", err
		}
		req.Header.Set("Authorization", "Bearer "+strings.TrimSpace(cfg.APIKey))
		req.Header.Set("Content-Type", writer.FormDataContentType())

		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			return "", err
		}

		raw, _ := io.ReadAll(resp.Body)
		_ = resp.Body.Close()
		if resp.StatusCode >= http.StatusBadRequest {
			log.Printf("transcribe response error: chunk=%q status=%d body=%s", filepath.Base(chunkPath), resp.StatusCode, trimLogBody(raw))
			lastErr = fmt.Errorf("transcription failed: %s", parseAPIError(raw))
			if resp.StatusCode == http.StatusNotFound && index < len(endpoints)-1 {
				log.Printf("transcribe retry with fallback endpoint: from=%q to=%q", endpoint, endpoints[index+1])
				continue
			}
			return "", lastErr
		}

		var payload map[string]any
		if err := json.Unmarshal(raw, &payload); err == nil {
			if text, ok := payload["text"].(string); ok {
				return text, nil
			}
			if text, ok := payload["output_text"].(string); ok {
				return text, nil
			}
		}

		result := strings.TrimSpace(string(raw))
		if result == "" {
			return "", errors.New("empty transcription response")
		}
		log.Printf("transcribe response ok: chunk=%q chars=%d", filepath.Base(chunkPath), len(result))
		return result, nil
	}

	if lastErr != nil {
		return "", lastErr
	}
	return "", errors.New("transcription request failed")
}

func generateMarkdown(cfg aiConfig, transcript string, tags []string) (string, error) {
	systemPrompt := strings.TrimSpace(cfg.MarkdownPrompt)
	if systemPrompt == "" {
		systemPrompt = "You transform transcripts into polished Chinese markdown notes with sections, summary, action items, and key quotes when available."
	}

	userPrompt := strings.Join([]string{
		"??????????? Markdown ???",
		"?????????????????????",
		"???" + strings.Join(normalizeTags(tags), ", "),
		"?????\n" + transcript,
	}, "\n\n")

	payload := map[string]any{
		"model":  cfg.Model,
		"stream": true,
		"messages": []map[string]string{
			{"role": "system", "content": systemPrompt},
			{"role": "user", "content": userPrompt},
		},
	}

	body, err := json.Marshal(payload)
	if err != nil {
		return "", err
	}

	endpoints, err := endpointCandidates(cfg.BaseURL, "chat/completions")
	if err != nil {
		return "", err
	}

	var lastErr error
	for index, endpoint := range endpoints {
		log.Printf("markdown request: endpoint=%q model=%q tags=%d transcript_chars=%d", endpoint, strings.TrimSpace(cfg.Model), len(tags), len(transcript))

		req, err := http.NewRequest(http.MethodPost, endpoint, bytes.NewReader(body))
		if err != nil {
			return "", err
		}
		req.Header.Set("Authorization", "Bearer "+strings.TrimSpace(cfg.APIKey))
		req.Header.Set("Content-Type", "application/json")

		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			return "", err
		}

		if resp.StatusCode >= http.StatusBadRequest {
			raw, _ := io.ReadAll(resp.Body)
			_ = resp.Body.Close()
			log.Printf("markdown response error: status=%d body=%s", resp.StatusCode, trimLogBody(raw))
			lastErr = fmt.Errorf("markdown generation failed: %s", parseAPIError(raw))
			if resp.StatusCode == http.StatusNotFound && index < len(endpoints)-1 {
				log.Printf("markdown retry with fallback endpoint: from=%q to=%q", endpoint, endpoints[index+1])
				continue
			}
			return "", lastErr
		}

		scanner := bufio.NewScanner(resp.Body)
		scanner.Buffer(make([]byte, 0, 1024), 1024*1024)

		var builder strings.Builder
		for scanner.Scan() {
			line := strings.TrimSpace(scanner.Text())
			if line == "" || !strings.HasPrefix(line, "data:") {
				continue
			}
			data := strings.TrimSpace(strings.TrimPrefix(line, "data:"))
			if data == "[DONE]" {
				break
			}

			var streamPayload map[string]any
			if err := json.Unmarshal([]byte(data), &streamPayload); err != nil {
				continue
			}
			choices, _ := streamPayload["choices"].([]any)
			if len(choices) == 0 {
				continue
			}
			choice, _ := choices[0].(map[string]any)
			delta, _ := choice["delta"].(map[string]any)
			content, _ := delta["content"].(string)
			builder.WriteString(content)
		}
		_ = resp.Body.Close()

		if err := scanner.Err(); err != nil {
			return "", err
		}

		result := strings.TrimSpace(builder.String())
		if result == "" {
			return "", errors.New("empty markdown response")
		}
		log.Printf("markdown response ok: chars=%d", len(result))
		return result, nil
	}

	if lastErr != nil {
		return "", lastErr
	}
	return "", errors.New("markdown request failed")
}

func trimLogBody(raw []byte) string {
	text := strings.Join(strings.Fields(string(raw)), " ")
	if len(text) > 280 {
		return text[:280] + "..."
	}
	return text
}

func probeDuration(filePath string) (float64, error) {
	if !commandAvailable("ffprobe") {
		return 0, errors.New("ffprobe not available")
	}

	cmd := exec.Command("ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", filePath)
	output, err := cmd.Output()
	if err != nil {
		return 0, err
	}
	return strconv.ParseFloat(strings.TrimSpace(string(output)), 64)
}

func saveItem(item itemRecord) error {
	item.UpdatedAt = time.Now()
	if item.Tags == nil {
		item.Tags = []string{}
	}
	if item.AudioTracks == nil {
		item.AudioTracks = []audioTrack{}
	}
	path := filepath.Join("data", "items", item.ID, itemManifestName)
	file, err := os.Create(path)
	if err != nil {
		return err
	}
	defer file.Close()

	encoder := json.NewEncoder(file)
	encoder.SetIndent("", "  ")
	return encoder.Encode(item)
}

func loadItem(itemID string) (itemRecord, error) {
	path := filepath.Join("data", "items", itemID, itemManifestName)
	file, err := os.Open(path)
	if err != nil {
		return itemRecord{}, err
	}
	defer file.Close()

	var item itemRecord
	if err := json.NewDecoder(file).Decode(&item); err != nil {
		return itemRecord{}, err
	}
	if item.Tags == nil {
		item.Tags = []string{}
	}
	if item.AudioTracks == nil {
		item.AudioTracks = []audioTrack{}
	}
	if item.ChunkDurationSec == 0 {
		item.ChunkDurationSec = chunkDurationSec
	}
	if item.ChunkOverlapSec == 0 {
		item.ChunkOverlapSec = chunkOverlapSec
	}
	if item.ChunkCount == 0 {
		item.ChunkCount = estimateChunkCount(item.DurationSec, item.ChunkDurationSec, item.ChunkOverlapSec)
	}
	return item, nil
}

func fileURL(itemID, name string) string {
	return fmt.Sprintf("/files/%s/%s", url.PathEscape(itemID), url.PathEscape(name))
}

func defaultMarkdown(item itemRecord) string {
	transcript := strings.TrimSpace(item.Transcript)
	if transcript == "" {
		transcript = "??????"
	}
	tags := strings.Join(normalizeTags(item.Tags), ", ")
	if tags == "" {
		tags = "???"
	}
	trackInfo := "?????"
	for _, track := range item.AudioTracks {
		if track.Index == item.SelectedTrack {
			trackInfo = track.DisplayName
			break
		}
	}
	return strings.Join([]string{
		"# " + strings.TrimSuffix(item.FileName, filepath.Ext(item.FileName)),
		"",
		"## ????",
		"- ???" + item.FileName,
		fmt.Sprintf("- ???%.1f ?", item.DurationSec),
		fmt.Sprintf("- ???%s", trackInfo),
		fmt.Sprintf("- ???%d ???? %d ???? %d ?", item.ChunkCount, item.ChunkDurationSec, item.ChunkOverlapSec),
		"- ???" + tags,
		"",
		"## ????",
		transcript,
	}, "\n")
}

func appendTranscriptChunk(current, incoming string) (string, string) {
	incoming = strings.TrimSpace(incoming)
	if incoming == "" {
		return current, ""
	}
	if strings.TrimSpace(current) == "" {
		clean := normalizeTranscriptSpacing(incoming)
		return clean, clean
	}

	trimmedIncoming := trimTranscriptOverlap(current, incoming)
	trimmedIncoming = repairTranscriptBoundary(current, trimmedIncoming)
	trimmedIncoming = normalizeTranscriptSpacing(trimmedIncoming)
	if trimmedIncoming == "" {
		return current, ""
	}

	separator := "\n\n"
	if shouldInlineTranscriptJoin(current, trimmedIncoming) {
		separator = " "
	}

	delta := separator + trimmedIncoming
	merged := strings.TrimRightFunc(current, unicode.IsSpace) + delta
	return merged, delta
}

func trimTranscriptOverlap(previous, incoming string) string {
	previous = strings.TrimSpace(previous)
	incoming = strings.TrimSpace(incoming)
	if previous == "" || incoming == "" {
		return incoming
	}

	normalizedPrev := normalizeTranscriptForMatch(previous)
	normalizedIncoming := normalizeTranscriptForMatch(incoming)

	maxWindow := minInt(len(normalizedPrev), len(normalizedIncoming))
	best := 0
	for size := maxWindow; size >= 24; size-- {
		if normalizedPrev[len(normalizedPrev)-size:] == normalizedIncoming[:size] {
			best = size
			break
		}
	}
	if best == 0 {
		return incoming
	}

	trimmed := strings.TrimSpace(incoming[best:])
	if trimmed == "" {
		return ""
	}
	return trimmed
}

func repairTranscriptBoundary(previous, incoming string) string {
	previous = strings.TrimSpace(previous)
	incoming = strings.TrimSpace(incoming)
	if previous == "" || incoming == "" {
		return incoming
	}

	incoming = strings.TrimLeft(incoming, "??????,.!?;:\n ")
	if incoming == "" {
		return ""
	}

	prevTail := tailRunes(previous, 48)
	incomingHead := headRunes(incoming, 48)

	if !endsWithSentencePunctuation(previous) && !startsWithListMarker(incoming) {
		if shared := longestCommonPrefixByWords(prevTail, incomingHead); shared != "" {
			trimmed := strings.TrimSpace(strings.TrimPrefix(incoming, shared))
			if trimmed == "" {
				return ""
			}
			incoming = trimmed
		}
	}

	return incoming
}

func shouldInlineTranscriptJoin(previous, incoming string) bool {
	previous = strings.TrimSpace(previous)
	incoming = strings.TrimSpace(incoming)
	if previous == "" || incoming == "" {
		return false
	}
	if startsWithListMarker(incoming) {
		return false
	}
	return !endsWithSentencePunctuation(previous)
}

func normalizeTranscriptSpacing(text string) string {
	text = strings.TrimSpace(text)
	if text == "" {
		return ""
	}

	text = strings.ReplaceAll(text, "\r\n", "\n")
	text = strings.ReplaceAll(text, "\r", "\n")
	paragraphs := strings.Split(text, "\n")
	cleaned := make([]string, 0, len(paragraphs))
	for _, paragraph := range paragraphs {
		paragraph = strings.Join(strings.Fields(paragraph), " ")
		if paragraph != "" {
			cleaned = append(cleaned, paragraph)
		}
	}
	return strings.Join(cleaned, "\n")
}

func normalizeTranscriptForMatch(text string) string {
	replacer := strings.NewReplacer(
		"\n", " ",
		"\r", " ",
		"\t", " ",
		"?", ",",
		"?", ".",
		"?", ";",
		"?", ":",
		"?", "?",
		"?", "!",
		"?", ",",
	)
	text = replacer.Replace(strings.ToLower(strings.TrimSpace(text)))
	return strings.Join(strings.Fields(text), " ")
}

func endsWithSentencePunctuation(text string) bool {
	text = strings.TrimSpace(text)
	if text == "" {
		return false
	}
	last, _ := utf8.DecodeLastRuneInString(text)
	switch last {
	case '.', '!', '?', ';', ':':
		return true
	default:
		return false
	}
}

func startsWithListMarker(text string) bool {
	text = strings.TrimSpace(text)
	if text == "" {
		return false
	}
	prefixes := []string{"- ", "* ", "1.", "2.", "3.", "??", "??", "??", "1?", "2?", "3?", "##", "###"}
	for _, prefix := range prefixes {
		if strings.HasPrefix(text, prefix) {
			return true
		}
	}
	return false
}

func longestCommonPrefixByWords(a, b string) string {
	aWords := strings.Fields(a)
	bWords := strings.Fields(b)
	limit := minInt(len(aWords), len(bWords))
	matched := make([]string, 0, limit)
	for i := 0; i < limit; i++ {
		if aWords[i] != bWords[i] {
			break
		}
		matched = append(matched, aWords[i])
	}
	if len(matched) < 3 {
		return ""
	}
	return strings.Join(matched, " ")
}

func headRunes(text string, n int) string {
	runes := []rune(text)
	if len(runes) <= n {
		return string(runes)
	}
	return string(runes[:n])
}

func tailRunes(text string, n int) string {
	runes := []rune(text)
	if len(runes) <= n {
		return string(runes)
	}
	return string(runes[len(runes)-n:])
}

func minInt(a, b int) int {
	if a < b {
		return a
	}
	return b
}

func normalizeTags(tags []string) []string {
	seen := map[string]struct{}{}
	normalized := make([]string, 0, len(tags))
	for _, tag := range tags {
		clean := strings.TrimSpace(tag)
		if clean == "" {
			continue
		}
		key := strings.ToLower(clean)
		if _, exists := seen[key]; exists {
			continue
		}
		seen[key] = struct{}{}
		normalized = append(normalized, clean)
	}
	return normalized
}

func chunkText(text string, maxLen int) []string {
	if len(text) <= maxLen {
		return []string{text}
	}
	chunks := []string{}
	for len(text) > maxLen {
		splitAt := strings.LastIndex(text[:maxLen], "\n")
		if splitAt < maxLen/2 {
			splitAt = maxLen
		}
		chunks = append(chunks, text[:splitAt])
		text = text[splitAt:]
	}
	if text != "" {
		chunks = append(chunks, text)
	}
	return chunks
}

func joinURL(base, path string) (string, error) {
	base = strings.TrimSpace(base)
	if base == "" {
		return "", errors.New("base URL is required")
	}
	parsed, err := url.Parse(base)
	if err != nil {
		return "", err
	}
	if parsed.Path == "" {
		parsed.Path = "/"
	} else if !strings.HasSuffix(parsed.Path, "/") {
		parsed.Path += "/"
	}
	ref, err := url.Parse(strings.TrimLeft(path, "/"))
	if err != nil {
		return "", err
	}
	return parsed.ResolveReference(ref).String(), nil
}

func endpointCandidates(base, path string) ([]string, error) {
	trimmedBase := strings.TrimRight(strings.TrimSpace(base), "/")
	if trimmedBase == "" {
		return nil, errors.New("base URL is required")
	}

	normalizedPath := "/" + strings.TrimLeft(path, "/")
	candidates := []string{}

	if strings.HasSuffix(strings.ToLower(trimmedBase), strings.ToLower(normalizedPath)) {
		candidates = append(candidates, trimmedBase)
	}

	primary, err := joinURL(trimmedBase, path)
	if err != nil {
		return nil, err
	}
	if len(candidates) == 0 || candidates[len(candidates)-1] != primary {
		candidates = append(candidates, primary)
	}

	if !strings.HasSuffix(strings.ToLower(trimmedBase), "/v1") {
		fallback, err := joinURL(trimmedBase+"/v1", path)
		if err == nil && !containsString(candidates, fallback) {
			candidates = append(candidates, fallback)
		}
	}
	return candidates, nil
}

func containsString(values []string, target string) bool {
	for _, value := range values {
		if value == target {
			return true
		}
	}
	return false
}

func parseAPIError(raw []byte) string {
	raw = bytes.TrimSpace(raw)
	if len(raw) == 0 {
		return "empty error response"
	}

	var payload map[string]any
	if err := json.Unmarshal(raw, &payload); err == nil {
		if nested, ok := payload["error"].(map[string]any); ok {
			if message, ok := nested["message"].(string); ok {
				return message
			}
		}
		if message, ok := payload["error"].(string); ok {
			return message
		}
		if message, ok := payload["message"].(string); ok {
			return message
		}
	}
	return string(raw)
}

func commandAvailable(name string) bool {
	_, err := exec.LookPath(name)
	return err == nil
}

func sanitizeFileName(name string) string {
	name = filepath.Base(strings.TrimSpace(name))
	name = strings.ReplaceAll(name, " ", "-")
	if name == "" {
		return "upload.bin"
	}
	return name
}

func isMediaFile(header *multipart.FileHeader) bool {
	contentType := strings.ToLower(strings.TrimSpace(header.Header.Get("Content-Type")))
	fileName := strings.ToLower(strings.TrimSpace(header.Filename))
	if strings.HasPrefix(contentType, "audio/") || strings.HasPrefix(contentType, "video/") || strings.Contains(contentType, "flv") {
		return true
	}
	ext := strings.ToLower(filepath.Ext(fileName))
	if isAudioExtension(ext) || isVideoExtension(ext) {
		return true
	}
	return strings.HasSuffix(fileName, ".flv")
}

func isAudioExtension(ext string) bool {
	switch ext {
	case ".mp3", ".wav", ".m4a", ".aac", ".ogg", ".flac", ".webm":
		return true
	default:
		return false
	}
}

func isVideoExtension(ext string) bool {
	switch ext {
	case ".mp4", ".mov", ".avi", ".mkv", ".webm", ".m4v", ".flv":
		return true
	default:
		return false
	}
}

func staticHandler(root string) http.Handler {
	fs := http.FileServer(http.Dir(root))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		path := filepath.Clean(strings.TrimPrefix(r.URL.Path, "/"))
		if path == "." || path == "" {
			serveFileIfExists(w, r, filepath.Join(root, "index.html"), fs)
			return
		}

		htmlPath := filepath.Join(root, path+".html")
		if info, err := os.Stat(htmlPath); err == nil && !info.IsDir() {
			http.ServeFile(w, r, htmlPath)
			return
		}

		fullPath := filepath.Join(root, path)
		info, err := os.Stat(fullPath)
		switch {
		case err == nil && !info.IsDir():
			fs.ServeHTTP(w, r)
			return
		case err == nil && info.IsDir():
			indexPath := filepath.Join(fullPath, "index.html")
			if _, statErr := os.Stat(indexPath); statErr == nil {
				http.ServeFile(w, r, indexPath)
				return
			}
		case errors.Is(err, os.ErrNotExist):
			serveFileIfExists(w, r, filepath.Join(root, "index.html"), fs)
			return
		}
		fs.ServeHTTP(w, r)
	})
}

func serveFileIfExists(w http.ResponseWriter, r *http.Request, path string, fallback http.Handler) {
	if _, err := os.Stat(path); err == nil {
		http.ServeFile(w, r, path)
		return
	}
	if strings.HasPrefix(r.URL.Path, "/api/") {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.WriteHeader(http.StatusServiceUnavailable)
	_, _ = w.Write([]byte("frontend build not found, run `npm run build:web` to generate static assets"))
	_ = fallback
}

func withCORS(next http.Handler) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type, Authorization")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	}
}

func logRequests(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		log.Printf("%s %s", r.Method, r.URL.Path)
		next.ServeHTTP(w, r)
	})
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func writeError(w http.ResponseWriter, status int, message string) {
	writeJSON(w, status, apiError{Error: message})
}

func envOrDefault(key, fallback string) string {
	value := strings.TrimSpace(os.Getenv(key))
	if value == "" {
		return fallback
	}
	return value
}
