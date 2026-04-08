"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import {
  Download,
  FileAudio,
  FileJson,
  Loader2,
  PlayCircle,
  Plus,
  Save,
  Settings2,
  Sparkles,
  Tag,
  Upload,
  Wand2,
  Wifi,
  Waves,
  X,
} from "lucide-react"
import { Panel as ResizePanel, PanelGroup, PanelResizeHandle } from "react-resizable-panels"
import { Button } from "@/components/ui/button"
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
} from "@/components/ui/drawer"
import {
  AIConfig,
  testAIConnectivity,
  exportItemUrl,
  resolveApiAssetUrl,
  streamMarkdown,
  streamTranscription,
  switchAudioTrack,
  type ItemRecord,
  updateDocument,
  updateTags,
  uploadMedia,
} from "@/lib/api"
import { cn } from "@/lib/utils"

const configStorageKey = "ai-translate-config"

const defaultConfig: AIConfig = {
  baseUrl: "https://api.openai.com/v1",
  apiKey: "",
  model: "gpt-4o-mini-transcribe",
  language: "zh",
  transcriptPrompt: "请按自然段输出转写结果，尽量保留语气词和时间顺序。",
  markdownPrompt: "请把转写整理成中文 Markdown 文档，包含标题、摘要、要点、行动项和关键摘录。",
}

const languageOptions = [
  { value: "", label: "自动识别" },
  { value: "zh", label: "中文" },
  { value: "en", label: "English" },
  { value: "ja", label: "日本語" },
  { value: "ko", label: "한국어" },
  { value: "fr", label: "Français" },
  { value: "de", label: "Deutsch" },
  { value: "es", label: "Español" },
  { value: "ru", label: "Русский" },
]

export function StudioWorkbench() {
  const [dragActive, setDragActive] = useState(false)
  const [configOpen, setConfigOpen] = useState(false)
  const [item, setItem] = useState<ItemRecord | null>(null)
  const [config, setConfig] = useState<AIConfig>(defaultConfig)
  const [transcript, setTranscript] = useState("")
  const [markdown, setMarkdown] = useState("")
  const [tagInput, setTagInput] = useState("")
  const [tags, setTags] = useState<string[]>([])
  const [status, setStatus] = useState("等待上传文件")
  const [error, setError] = useState("")
  const [isUploading, setIsUploading] = useState(false)
  const [isTranscribing, setIsTranscribing] = useState(false)
  const [isGeneratingMarkdown, setIsGeneratingMarkdown] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [isSwitchingTrack, setIsSwitchingTrack] = useState(false)
  const [isTestingConnectivity, setIsTestingConnectivity] = useState(false)
  const [logs, setLogs] = useState<string[]>([])
  const logViewportRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const saved = window.localStorage.getItem(configStorageKey)
    if (!saved) return

    try {
      const parsed = JSON.parse(saved) as Partial<AIConfig>
      setConfig({ ...defaultConfig, ...parsed })
    } catch {
      window.localStorage.removeItem(configStorageKey)
    }
  }, [])

  useEffect(() => {
    window.localStorage.setItem(configStorageKey, JSON.stringify(config))
  }, [config])

  useEffect(() => {
    const node = logViewportRef.current
    if (!node) return
    node.scrollTop = node.scrollHeight
  }, [logs])

  const audioUrl = item ? resolveApiAssetUrl(item.audioUrl) : ""
  const mediaUrl = item ? resolveApiAssetUrl(item.mediaUrl) : ""
  const previewBlocks = useMemo(() => buildPreviewBlocks(markdown), [markdown])
  const hasMultipleTracks = (item?.audioTracks?.length ?? 0) > 1
  const isLongAudio = (item?.chunkCount ?? 1) > 1
  const isBusy = isUploading || isTranscribing || isGeneratingMarkdown || isSaving || isSwitchingTrack

  const appendLog = (message: string) => {
    const stamp = new Date().toLocaleTimeString("zh-CN", { hour12: false })
    const entry = `[${stamp}] ${message}`
    setLogs((current) => [...current.slice(-199), entry])
    if (typeof window !== "undefined") {
      console.info("[studio]", entry)
    }
  }

  const syncItem = (nextItem: ItemRecord) => {
    setItem(nextItem)
    setTranscript(nextItem.transcript ?? "")
    setMarkdown(nextItem.markdown ?? "")
    setTags(nextItem.tags ?? [])
    appendLog(`已同步条目 ${nextItem.id}，文件：${nextItem.fileName}`)
  }

  const handleFile = async (file: File) => {
    setError("")
    setStatus("正在上传并提取音频")
    setIsUploading(true)
    appendLog(`开始上传文件：${file.name} (${file.size} bytes)`)

    try {
      const uploaded = await uploadMedia(file)
      syncItem(uploaded)
      if ((uploaded.audioTracks?.length ?? 0) > 1) {
        setStatus(`检测到 ${uploaded.audioTracks.length} 条音轨，请先确认音轨`)
        appendLog(`上传完成，检测到 ${uploaded.audioTracks.length} 条音轨`)
      } else if ((uploaded.chunkCount ?? 1) > 1) {
        setStatus(`文件已上传，将按 ${uploaded.chunkCount} 段处理`)
        appendLog(`上传完成，长音频将按 ${uploaded.chunkCount} 段处理`)
      } else {
        setStatus("文件已上传，可开始转写")
        appendLog("上传完成，可开始转写")
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "上传失败")
      setStatus("上传失败")
      appendLog(`上传失败：${err instanceof Error ? err.message : "未知错误"}`)
    } finally {
      setIsUploading(false)
    }
  }

  const handleInputFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file) return
    await handleFile(file)
    event.target.value = ""
  }

  const handleSwitchTrack = async (trackIndex: number) => {
    if (!item || trackIndex === item.selectedTrack) return

    setError("")
    setStatus(`正在切换到音轨 ${trackIndex + 1}`)
    setIsSwitchingTrack(true)
    appendLog(`开始切换音轨到 #${trackIndex + 1}`)

    try {
      const updated = await switchAudioTrack(item.id, trackIndex)
      syncItem(updated)
      setStatus("音轨已切换，当前预计 " + updated.chunkCount + " 段")
      appendLog(`音轨切换完成，当前预计 ${updated.chunkCount} 段`)
    } catch (err) {
      setError(err instanceof Error ? err.message : "切换音轨失败")
      setStatus("切换音轨失败")
      appendLog(`切换音轨失败：${err instanceof Error ? err.message : "未知错误"}`)
    } finally {
      setIsSwitchingTrack(false)
    }
  }

  const handleTranscribe = async () => {
    if (!item) {
      setError("请先上传文件")
      return
    }

    setError("")
    setStatus("准备开始 AI 流式转写")
    setTranscript("")
    setIsTranscribing(true)
    appendLog(`开始转写，条目：${item.id}`)

    try {
      await streamTranscription(item.id, config, (event) => {
        if (event.type === "status") {
          setStatus(event.message ?? "正在转写")
          appendLog(event.message ?? "正在转写")
        }
        if (event.type === "transcript-delta") {
          setTranscript((current) => current + (event.delta ?? ""))
          if (event.chunk) {
            appendLog(`收到第 ${event.chunk} 段转写增量`)
          }
        }
        if (event.type === "error") {
          appendLog(`转写流错误：${event.message ?? "未知错误"}`)
        }
        if (event.type === "complete" && event.item) {
          syncItem(event.item)
          setStatus("转写完成，共处理 " + event.item.chunkCount + " 段")
          appendLog(`转写完成，共处理 ${event.item.chunkCount} 段`)
        }
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : "转写失败")
      setStatus("转写失败")
      appendLog(`转写失败：${err instanceof Error ? err.message : "未知错误"}`)
    } finally {
      setIsTranscribing(false)
    }
  }

  const handleTestConnectivity = async () => {
    setError("")
    setStatus("正在测试 AI 连通性")
    setIsTestingConnectivity(true)
    appendLog(`开始测试 AI 连通性：${config.baseUrl || "未填写 Base URL"}`)

    try {
      const result = await testAIConnectivity(config)
      setStatus(result.message)
      appendLog(`AI 连通性测试结果：${result.message}`)
      appendLog(`测试端点：${result.endpoint}${result.statusCode ? `，状态码 ${result.statusCode}` : ""}`)
      if (result.detail) {
        appendLog(`测试详情：${result.detail}`)
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : "AI 连通性测试失败"
      setError(message)
      setStatus("AI 连通性测试失败")
      appendLog(`AI 连通性测试失败：${message}`)
    } finally {
      setIsTestingConnectivity(false)
    }
  }

  const handleGenerateMarkdown = async () => {
    if (!item) {
      setError("请先上传文件")
      return
    }
    if (!transcript.trim()) {
      setError("请先完成转写，或在转写区粘贴文本")
      return
    }

    setError("")
    setStatus("正在生成 Markdown")
    setMarkdown("")
    setIsGeneratingMarkdown(true)
    appendLog(`开始生成 Markdown，条目：${item.id}`)

    try {
      await streamMarkdown(item.id, { config, transcript, tags }, (event) => {
        if (event.type === "status") {
          setStatus(event.message ?? "正在生成 Markdown")
          appendLog(event.message ?? "正在生成 Markdown")
        }
        if (event.type === "markdown-delta") {
          setMarkdown((current) => current + (event.delta ?? ""))
          appendLog(`收到 Markdown 增量，长度 ${event.delta?.length ?? 0}`)
        }
        if (event.type === "error") {
          appendLog(`Markdown 流错误：${event.message ?? "未知错误"}`)
        }
        if (event.type === "complete" && event.item) {
          syncItem(event.item)
          setStatus("Markdown 已生成")
          appendLog("Markdown 已生成")
        }
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : "Markdown 生成失败")
      setStatus("Markdown 生成失败")
      appendLog(`Markdown 生成失败：${err instanceof Error ? err.message : "未知错误"}`)
    } finally {
      setIsGeneratingMarkdown(false)
    }
  }

  const handleSaveDocument = async () => {
    if (!item) {
      setError("请先上传文件")
      return
    }

    setError("")
    setIsSaving(true)
    setStatus("正在保存文档")
    appendLog(`开始保存文档，条目：${item.id}`)

    try {
      const saved = await updateDocument(item.id, { transcript, markdown, tags })
      syncItem(saved)
      setStatus("文档已保存")
      appendLog("文档已保存")
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存失败")
      setStatus("保存失败")
      appendLog(`保存失败：${err instanceof Error ? err.message : "未知错误"}`)
    } finally {
      setIsSaving(false)
    }
  }

  const persistTags = async (nextTags: string[]) => {
    setTags(nextTags)
    if (!item) return

    try {
      const saved = await updateTags(item.id, nextTags)
      syncItem(saved)
      setStatus("标签已更新")
      appendLog(`标签已更新：${nextTags.join(", ") || "空"}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : "标签保存失败")
      appendLog(`标签保存失败：${err instanceof Error ? err.message : "未知错误"}`)
    }
  }

  const handleAddTag = async () => {
    const nextTag = tagInput.trim()
    if (!nextTag) return
    setTagInput("")
    await persistTags(Array.from(new Set([...tags, nextTag])))
  }

  const handleRemoveTag = async (tag: string) => {
    await persistTags(tags.filter((entry) => entry !== tag))
  }

  const uploadMetaTags = item
    ? [
        item.fileName,
        item.durationSec.toFixed(1) + " 秒",
        item.chunkCount + " 段",
        hasMultipleTracks ? item.audioTracks.length + " 音轨" : "单音轨",
      ]
    : ["支持音频 / 视频 / FLV", "拖拽上传", "自动提取音频"]

  return (
    <div className="min-h-screen bg-[radial-gradient(circle_at_top,_rgba(45,212,191,0.12),_transparent_24%),linear-gradient(180deg,_rgb(15,23,42)_0%,_rgb(2,6,23)_100%)] text-foreground">
      <header className="sticky top-0 z-20 border-b border-white/10 bg-slate-950/70 backdrop-blur-xl">
        <div className="mx-auto flex max-w-[1600px] items-center justify-between px-4 py-4 sm:px-6 lg:px-8">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/8 text-[#2dd4bf] shadow-[0_0_30px_rgba(45,212,191,0.14)]">
              <Wand2 className="h-5 w-5" />
            </div>
            <div>
              <div className="text-sm font-medium uppercase tracking-[0.28em] text-[#2dd4bf]/80">AI Translate Studio</div>
              <div className="text-lg font-semibold text-white">音视频工作台</div>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <Drawer open={configOpen} onOpenChange={setConfigOpen} direction="right">
              <DrawerTrigger asChild>
                <Button variant="outline" className={ghostButtonClassName}>
                  <Settings2 className="mr-2 h-4 w-4" />
                  AI 配置
                </Button>
              </DrawerTrigger>
              <DrawerContent className="border-white/10 bg-slate-950/90 text-white backdrop-blur-2xl">
                <DrawerHeader className="border-b border-white/10 px-5 py-4 text-left">
                  <DrawerTitle className="text-lg text-white">AI API 配置</DrawerTitle>
                  <DrawerDescription className="text-slate-400">
                    配置兼容 OpenAI 风格接口。默认收起，减少主工作台干扰。
                  </DrawerDescription>
                </DrawerHeader>

                <div className="space-y-4 overflow-y-auto px-5 py-5">
                  <Field label="Base URL">
                    <input
                      value={config.baseUrl}
                      onChange={(event) => setConfig((current) => ({ ...current, baseUrl: event.target.value }))}
                      className={inputClassName}
                      placeholder="https://api.openai.com/v1"
                    />
                  </Field>

                  <Field label="Model">
                    <input
                      value={config.model}
                      onChange={(event) => setConfig((current) => ({ ...current, model: event.target.value }))}
                      className={inputClassName}
                      placeholder="gpt-4o-mini-transcribe"
                    />
                  </Field>

                  <Field label="API Key">
                    <input
                      type="password"
                      value={config.apiKey}
                      onChange={(event) => setConfig((current) => ({ ...current, apiKey: event.target.value }))}
                      className={inputClassName}
                      placeholder="sk-..."
                    />
                  </Field>

                  <Field label="Language">
                    <select
                      value={config.language}
                      onChange={(event) => setConfig((current) => ({ ...current, language: event.target.value }))}
                      className={selectClassName}
                    >
                      {languageOptions.map((option) => (
                        <option key={option.value || "auto"} value={option.value} className="bg-slate-900 text-white">
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </Field>

                  <Field label="转写 Prompt">
                    <PromptTextarea
                      value={config.transcriptPrompt}
                      onChange={(event) => setConfig((current) => ({ ...current, transcriptPrompt: event.target.value }))}
                      placeholder="点击后展开，输入转写约束"
                    />
                  </Field>

                  <Field label="Markdown Prompt">
                    <PromptTextarea
                      value={config.markdownPrompt}
                      onChange={(event) => setConfig((current) => ({ ...current, markdownPrompt: event.target.value }))}
                      placeholder="点击后展开，输入文档生成约束"
                    />
                  </Field>

                  <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
                    <div className="mb-2 text-sm font-medium text-white">测试 AI 连通性</div>
                    <p className="mb-3 text-xs leading-6 text-slate-400">
                      先测试服务器到 AI 接口是否可达，再开始转写。支持检测你填写的是基地址还是完整接口地址。
                    </p>
                    <Button onClick={handleTestConnectivity} disabled={isTestingConnectivity} variant="outline" className={ghostButtonClassName}>
                      {isTestingConnectivity ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Wifi className="mr-2 h-4 w-4" />}
                      测试 AI 连通性
                    </Button>
                  </div>
                </div>

                <div className="border-t border-white/10 px-5 py-4">
                  <DrawerClose asChild>
                    <Button variant="outline" className={ghostButtonClassName}>
                      关闭配置
                    </Button>
                  </DrawerClose>
                </div>
              </DrawerContent>
            </Drawer>

            <a href="/">
              <Button variant="outline" className={ghostButtonClassName}>
                返回首页
              </Button>
            </a>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1600px] px-4 pb-16 pt-8 sm:px-6 lg:px-8">
        <div className="mb-8 flex flex-col gap-4 xl:flex-row xl:items-end xl:justify-between">
          <div className="max-w-3xl">
            <div className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/6 px-3 py-1.5 text-sm text-slate-300">
              <Sparkles className="h-4 w-4 text-[#2dd4bf]" />
              极简工作台
            </div>
            <h1 className="mt-4 text-3xl font-semibold tracking-tight text-white sm:text-4xl">
              上传、转写、整理、预览，在一个更干净的界面里完成。
            </h1>
            <p className="mt-3 max-w-2xl text-sm leading-7 text-slate-400 sm:text-base">
              左侧聚焦素材与状态，右侧聚焦转写与文档。AI 配置默认收起，避免打断工作流。
            </p>
          </div>

          <div className="flex flex-wrap gap-3">
            <Button onClick={handleTranscribe} disabled={!item || isUploading || isTranscribing || isSwitchingTrack} className={primaryButtonClassName}>
              {isTranscribing ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <FileAudio className="mr-2 h-4 w-4" />}
              开始转写
            </Button>
            <Button onClick={handleGenerateMarkdown} disabled={!item || !transcript.trim() || isGeneratingMarkdown || isSwitchingTrack} className={primaryButtonClassName}>
              {isGeneratingMarkdown ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Sparkles className="mr-2 h-4 w-4" />}
              生成 Markdown
            </Button>
            <Button onClick={handleSaveDocument} disabled={!item || isSaving} variant="outline" className={ghostButtonClassName}>
              {isSaving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
              保存
            </Button>
          </div>
        </div>

        <div className="grid gap-6 xl:grid-cols-[minmax(360px,1fr)_minmax(0,2fr)]">
          <div className="space-y-5">
            <GlassPanel title="上传素材" description="支持拖拽上传。上传后在下方展示文件状态、音轨与分段信息。">
              <label
                className={cn(
                  "relative block rounded-xl border border-dashed px-6 py-10 transition",
                  dragActive ? "border-[#2dd4bf]/60 bg-[#2dd4bf]/10" : "border-white/12 bg-white/[0.03] hover:border-white/20 hover:bg-white/[0.05]"
                )}
                onDragOver={(event) => {
                  event.preventDefault()
                  setDragActive(true)
                }}
                onDragLeave={(event) => {
                  event.preventDefault()
                  setDragActive(false)
                }}
                onDrop={(event) => {
                  event.preventDefault()
                  setDragActive(false)
                  const file = event.dataTransfer.files?.[0]
                  if (file) void handleFile(file)
                }}
              >
                <input type="file" accept="audio/*,video/*,.flv" className="absolute inset-0 cursor-pointer opacity-0" onChange={(event) => { void handleInputFile(event) }} disabled={isBusy} />
                <div className="flex flex-col items-center gap-4 text-center">
                  <div className="flex h-16 w-16 items-center justify-center rounded-xl bg-white/8 text-[#2dd4bf]">
                    {isUploading ? <Loader2 className="h-8 w-8 animate-spin" /> : <Upload className="h-8 w-8" />}
                  </div>
                  <div className="space-y-2">
                    <div className="text-lg font-semibold text-white">拖拽音视频到这里，或点击选择文件</div>
                    <div className="text-sm leading-6 text-slate-400">支持 MP4、MOV、FLV、MP3、WAV、M4A、AAC、WebM 等格式。</div>
                  </div>
                </div>
              </label>

              <div className="flex flex-wrap gap-2">
                <StatusTag>{status}</StatusTag>
                {uploadMetaTags.map((tag) => (
                  <StatusTag key={tag}>{tag}</StatusTag>
                ))}
              </div>

              {error && <div className="rounded-xl border border-rose-400/20 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">{error}</div>}
            </GlassPanel>

            <GlassPanel title="音轨与标签" description="切换音轨、查看长音频分段，并管理当前文档标签。">
              {!item && <div className="text-sm text-slate-400">上传文件后，这里会显示音轨、分段和标签信息。</div>}

              {item && (
                <div className="space-y-4">
                  <div className="flex flex-wrap gap-2">
                    <StatusTag icon={<Waves className="h-3.5 w-3.5" />}>{hasMultipleTracks ? item.audioTracks.length + " 条音轨" : "单音轨"}</StatusTag>
                    <StatusTag>{isLongAudio ? item.chunkCount + " 段处理" : "单段处理"}</StatusTag>
                    <StatusTag>{"重叠 " + item.chunkOverlapSec + " 秒"}</StatusTag>
                  </div>

                  <div className="grid gap-2">
                    {item.audioTracks.length === 0 && <div className="text-sm text-slate-400">未检测到独立音轨信息。</div>}
                    {item.audioTracks.map((track) => (
                      <button
                        key={track.index}
                        type="button"
                        onClick={() => {
                          void handleSwitchTrack(track.index)
                        }}
                        disabled={isBusy}
                        className={cn(
                          "rounded-xl border px-4 py-3 text-left text-sm transition",
                          item.selectedTrack === track.index
                            ? "border-[#2dd4bf]/40 bg-[#2dd4bf]/10 text-white"
                            : "border-white/10 bg-white/[0.03] text-slate-300 hover:border-white/20 hover:bg-white/[0.05]"
                        )}
                      >
                        <div className="font-medium">{track.displayName}</div>
                        <div className="mt-1 text-xs text-slate-400">{track.language || "未知语言"} / {track.codec || "未知编码"} / {track.channels || 0} 声道 / stream #{track.streamIndex}</div>
                      </button>
                    ))}
                  </div>

                  <div className="flex gap-3">
                    <input
                      value={tagInput}
                      onChange={(event) => setTagInput(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault()
                          void handleAddTag()
                        }
                      }}
                      className={inputClassName}
                      placeholder="输入标签后回车"
                    />
                    <Button onClick={handleAddTag} variant="outline" className={ghostButtonClassName}>
                      <Plus className="mr-2 h-4 w-4" />
                      添加
                    </Button>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {tags.length === 0 && <div className="text-sm text-slate-400">暂无标签</div>}
                    {tags.map((tag) => (
                      <button key={tag} type="button" onClick={() => { void handleRemoveTag(tag) }} className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.05] px-3 py-1.5 text-sm text-slate-200 transition hover:border-white/20">
                        <Tag className="h-3.5 w-3.5 text-[#2dd4bf]" />
                        {tag}
                        <X className="h-3.5 w-3.5 text-slate-400" />
                      </button>
                    ))}
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <a href={item ? exportItemUrl(item.id, "markdown") : undefined} target="_blank" rel="noreferrer">
                      <Button disabled={!item} variant="outline" className={cn(ghostButtonClassName, "w-full")}>
                        <Download className="mr-2 h-4 w-4" />
                        导出 Markdown
                      </Button>
                    </a>
                    <a href={item ? exportItemUrl(item.id, "json") : undefined} target="_blank" rel="noreferrer">
                      <Button disabled={!item} variant="outline" className={cn(ghostButtonClassName, "w-full")}>
                        <FileJson className="mr-2 h-4 w-4" />
                        导出 JSON
                      </Button>
                    </a>
                  </div>
                </div>
              )}
            </GlassPanel>

            <GlassPanel
              title="运行日志"
              description="点击转写或生成 Markdown 后，这里会实时输出状态、分段进度和错误信息。"
            >
              <div className="flex items-center justify-between">
                <div className="text-xs text-slate-500">保留最近 200 条</div>
                <Button
                  type="button"
                  variant="outline"
                  className={ghostButtonClassName}
                  onClick={() => setLogs([])}
                >
                  清空日志
                </Button>
              </div>
              <div
                ref={logViewportRef}
                className="max-h-[320px] overflow-y-auto rounded-xl border border-white/10 bg-slate-950/70 p-4 font-mono text-xs leading-6 text-slate-300"
              >
                {logs.length === 0 ? (
                  <div className="text-slate-500">暂无日志。点击“开始转写”后会在这里输出运行信息。</div>
                ) : (
                  logs.map((line, index) => (
                    <div key={index} className="break-all">
                      {line}
                    </div>
                  ))
                )}
              </div>
            </GlassPanel>
          </div>

          <div className="min-h-[980px]">
            <PanelGroup direction="vertical" className="gap-0">
              <ResizePanel defaultSize={42} minSize={30}>
                <GlassPanel className="h-full" title="转写与音频" description="左侧播放器试听提取音频，右侧实时写入可编辑转写文本。">
                  <div className="grid gap-5 2xl:grid-cols-[320px_minmax(0,1fr)]">
                    <div className="space-y-4 rounded-xl border border-white/10 bg-white/[0.04] p-4">
                      <div className="text-sm font-medium text-white">提取音频</div>
                      {audioUrl ? (
                        <audio controls className="w-full" src={audioUrl}>当前浏览器不支持音频播放。</audio>
                      ) : (
                        <div className="rounded-xl border border-dashed border-white/10 px-4 py-10 text-center text-sm text-slate-400">上传后在这里试听音频</div>
                      )}

                      {mediaUrl && (
                        <a href={mediaUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 text-sm text-slate-300 transition hover:text-white">
                          <PlayCircle className="h-4 w-4 text-[#2dd4bf]" />
                          打开原始媒体
                        </a>
                      )}
                    </div>

                    <div className="space-y-3">
                      <div className="flex items-center justify-between">
                        <div className="text-sm font-medium text-white">转写内容</div>
                        <div className="text-xs text-slate-500">实时追加，可手动修改</div>
                      </div>
                      <textarea value={transcript} onChange={(event) => setTranscript(event.target.value)} className={cn(textareaClassName, "min-h-[360px]")} placeholder="这里会实时追加 AI 转写结果。" />
                    </div>
                  </div>
                </GlassPanel>
              </ResizePanel>

              <PanelResizeHandle className="group relative my-2 flex h-4 items-center justify-center">
                <div className="h-px w-full bg-white/8 transition group-hover:bg-[#2dd4bf]/30" />
                <div className="absolute flex items-center gap-1 rounded-full border border-white/10 bg-slate-950 px-2 py-1 text-[10px] uppercase tracking-[0.24em] text-slate-500 transition group-hover:border-[#2dd4bf]/20 group-hover:text-[#2dd4bf]">Drag</div>
              </PanelResizeHandle>

              <ResizePanel defaultSize={58} minSize={32}>
                <GlassPanel className="h-full" title="Markdown 与预览" description="左侧编辑生成结果，右侧同步预览。">
                  <div className="grid gap-5 2xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
                    <div className="space-y-3">
                      <div className="flex items-center justify-between text-sm font-medium text-white">
                        <span>Markdown 编辑</span>
                        <span className="text-xs text-slate-500">支持持续修改</span>
                      </div>
                      <textarea value={markdown} onChange={(event) => setMarkdown(event.target.value)} className={cn(textareaClassName, "min-h-[560px]")} placeholder="点击“生成 Markdown”后，这里会流式填充内容。" />
                    </div>

                    <div className="space-y-3">
                      <div className="flex items-center justify-between text-sm font-medium text-white">
                        <span>实时预览</span>
                        <span className="text-xs text-slate-500">安全渲染</span>
                      </div>
                      <div className="min-h-[560px] rounded-xl border border-white/10 bg-white/[0.04] p-6">
                        {previewBlocks.length === 0 ? (
                          <div className="text-sm text-slate-400">生成或输入 Markdown 后，这里会显示实时预览。</div>
                        ) : (
                          <div className="space-y-4">{previewBlocks.map((block) => renderBlock(block))}</div>
                        )}
                      </div>
                    </div>
                  </div>
                </GlassPanel>
              </ResizePanel>
            </PanelGroup>
          </div>
        </div>
      </main>
    </div>
  )
}

function GlassPanel({ className, title, description, children }: { className?: string; title: string; description: string; children: React.ReactNode }) {
  return (
    <section className={cn("rounded-xl border border-white/10 bg-white/[0.045] p-5 shadow-[0_20px_50px_rgba(2,8,23,0.18)] backdrop-blur-xl", className)}>
      <div className="mb-4 space-y-1">
        <h2 className="text-lg font-semibold text-white">{title}</h2>
        <p className="text-sm leading-6 text-slate-400">{description}</p>
      </div>
      <div className="space-y-4">{children}</div>
    </section>
  )
}

function Field({ label, className, children }: { label: string; className?: string; children: React.ReactNode }) {
  return (
    <label className={cn("grid gap-2", className)}>
      <span className="text-sm font-medium text-slate-200">{label}</span>
      {children}
    </label>
  )
}

function StatusTag({ children, icon }: { children: React.ReactNode; icon?: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.05] px-3 py-1.5 text-xs text-slate-300">
      {icon}
      {children}
    </span>
  )
}

function PromptTextarea(props: React.ComponentProps<"textarea">) {
  const [expanded, setExpanded] = useState(false)
  const ref = useRef<HTMLTextAreaElement | null>(null)

  useEffect(() => {
    const node = ref.current
    if (!node) return
    node.style.height = "0px"
    const minHeight = expanded ? 132 : 44
    node.style.height = Math.max(node.scrollHeight, minHeight).toString() + "px"
  }, [expanded, props.value])

  return (
    <textarea
      {...props}
      ref={ref}
      rows={1}
      onFocus={(event) => {
        setExpanded(true)
        props.onFocus?.(event)
      }}
      className={cn(textareaClassName, "min-h-[44px] resize-none overflow-hidden")}
    />
  )
}

type PreviewBlock =
  | { type: "h1" | "h2" | "h3"; value: string; key: string }
  | { type: "bullet"; value: string; key: string; ordered?: boolean; order?: number }
  | { type: "blockquote"; value: string; key: string }
  | { type: "code"; value: string; key: string }
  | { type: "divider"; key: string }
  | { type: "paragraph"; value: string; key: string }

function buildPreviewBlocks(markdown: string): PreviewBlock[] {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n")
  const blocks: PreviewBlock[] = []
  let paragraphBuffer: string[] = []
  let codeBuffer: string[] = []
  let inCodeBlock = false

  const flushParagraph = () => {
    const value = paragraphBuffer.join(" ").trim()
    if (!value) return
    blocks.push({ type: "paragraph", value, key: `p-${blocks.length}-${value}` })
    paragraphBuffer = []
  }

  const flushCode = () => {
    if (codeBuffer.length === 0) return
    blocks.push({ type: "code", value: codeBuffer.join("\n"), key: `code-${blocks.length}` })
    codeBuffer = []
  }

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index]
    const line = rawLine.trim()

    if (line.startsWith("```")) {
      flushParagraph()
      if (inCodeBlock) {
        flushCode()
      }
      inCodeBlock = !inCodeBlock
      continue
    }

    if (inCodeBlock) {
      codeBuffer.push(rawLine)
      continue
    }

    if (!line) {
      flushParagraph()
      continue
    }

    if (/^---+$/.test(line) || /^\*\*\*+$/.test(line)) {
      flushParagraph()
      blocks.push({ type: "divider", key: `divider-${index}` })
      continue
    }

    if (line.startsWith("### ")) {
      flushParagraph()
      blocks.push({ type: "h3", value: line.slice(4), key: `h3-${index}-${line}` })
      continue
    }
    if (line.startsWith("## ")) {
      flushParagraph()
      blocks.push({ type: "h2", value: line.slice(3), key: `h2-${index}-${line}` })
      continue
    }
    if (line.startsWith("# ")) {
      flushParagraph()
      blocks.push({ type: "h1", value: line.slice(2), key: `h1-${index}-${line}` })
      continue
    }
    if (line.startsWith("> ")) {
      flushParagraph()
      blocks.push({ type: "blockquote", value: line.slice(2), key: `quote-${index}-${line}` })
      continue
    }
    if (/^[-*]\s+/.test(line)) {
      flushParagraph()
      blocks.push({ type: "bullet", value: line.replace(/^[-*]\s+/, ""), key: `ul-${index}-${line}` })
      continue
    }

    const orderedMatch = line.match(/^(\d+)\.\s+(.*)$/)
    if (orderedMatch) {
      flushParagraph()
      blocks.push({
        type: "bullet",
        value: orderedMatch[2],
        ordered: true,
        order: Number(orderedMatch[1]),
        key: `ol-${index}-${line}`,
      })
      continue
    }

    paragraphBuffer.push(line)
  }

  flushParagraph()
  flushCode()
  return blocks
}

function renderBlock(block: PreviewBlock) {
  if (block.type === "h1") return <h1 key={block.key} className="text-3xl font-semibold text-white">{block.value}</h1>
  if (block.type === "h2") return <h2 key={block.key} className="border-t border-white/10 pt-4 text-2xl font-semibold text-white">{block.value}</h2>
  if (block.type === "h3") return <h3 key={block.key} className="text-lg font-semibold text-slate-100">{block.value}</h3>
  if (block.type === "bullet") {
    return (
      <div key={block.key} className="flex items-start gap-3 text-slate-200">
        <span className="mt-0.5 flex min-w-5 items-center justify-center text-sm font-semibold text-[#2dd4bf]">
          {block.ordered ? `${block.order}.` : <span className="mt-2 h-2 w-2 rounded-full bg-[#2dd4bf]" />}
        </span>
        <span className="leading-7">{block.value}</span>
      </div>
    )
  }
  if (block.type === "blockquote") {
    return <blockquote key={block.key} className="border-l-2 border-[#2dd4bf]/50 pl-4 italic leading-7 text-slate-300">{block.value}</blockquote>
  }
  if (block.type === "code") {
    return <pre key={block.key} className="overflow-x-auto rounded-xl border border-white/10 bg-slate-950/80 p-4 text-sm leading-6 text-slate-200"><code>{block.value}</code></pre>
  }
  if (block.type === "divider") {
    return <div key={block.key} className="border-t border-white/10" />
  }
  return <p key={block.key} className="whitespace-pre-wrap leading-7 text-slate-300">{block.value}</p>
}

const inputClassName =
  "w-full rounded-xl border border-white/10 bg-white/[0.04] px-4 py-2.5 text-sm text-white outline-none transition placeholder:text-slate-500 focus:border-[#2dd4bf]/50 focus:ring-2 focus:ring-[#2dd4bf]/10"

const selectClassName =
  "w-full appearance-none rounded-xl border border-white/10 bg-slate-900 px-4 py-2.5 text-sm text-slate-100 outline-none transition focus:border-[#2dd4bf]/50 focus:ring-2 focus:ring-[#2dd4bf]/10"

const textareaClassName =
  "w-full rounded-xl border border-white/10 bg-white/[0.04] px-4 py-3 text-sm leading-7 text-white outline-none transition placeholder:text-slate-500 focus:border-[#2dd4bf]/50 focus:ring-2 focus:ring-[#2dd4bf]/10"

const primaryButtonClassName =
  "bg-[#2dd4bf] text-slate-950 shadow-[0_0_24px_rgba(45,212,191,0.18)] hover:bg-[#5eead4]"

const ghostButtonClassName =
  "border-white/12 bg-transparent text-white hover:bg-white/[0.06] hover:text-white"
