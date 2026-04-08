export interface AudioTrack {
  index: number
  label: string
  codec: string
  language: string
  channels: number
  sampleRate: string
  isDefault: boolean
  displayName: string
  streamIndex: number
}

export interface ItemRecord {
  id: string
  fileName: string
  mediaUrl: string
  audioUrl: string
  transcript: string
  markdown: string
  tags: string[]
  durationSec: number
  audioTracks: AudioTrack[]
  selectedTrack: number
  chunkCount: number
  chunkDurationSec: number
  chunkOverlapSec: number
  createdAt: string
  updatedAt: string
}

export interface AIConfig {
  baseUrl: string
  apiKey: string
  model: string
  language: string
  transcriptPrompt: string
  markdownPrompt: string
}

export interface StreamEvent {
  type: string
  message?: string
  delta?: string
  chunk?: number
  chunkCount?: number
  item?: ItemRecord
}

export interface AIConnectivityResult {
  ok: boolean
  message: string
  endpoint: string
  statusCode?: number
  detail?: string
}

function getApiBaseUrl() {
  const explicitBaseUrl = process.env.NEXT_PUBLIC_API_BASE_URL?.trim()
  if (explicitBaseUrl) {
    return explicitBaseUrl.replace(/\/$/, "")
  }

  if (typeof window !== "undefined") {
    return window.location.origin
  }

  return "http://127.0.0.1:8080"
}

async function parseError(response: Response) {
  const payload = (await response.json().catch(() => null)) as { error?: string } | null
  return payload?.error ?? `Request failed with status ${response.status}`
}

export function resolveApiAssetUrl(path: string) {
  if (!path) {
    return ""
  }

  if (/^https?:\/\//.test(path)) {
    return path
  }

  return new URL(path, `${getApiBaseUrl()}/`).toString()
}

export async function uploadMedia(file: File): Promise<ItemRecord> {
  const formData = new FormData()
  formData.append("file", file)

  const response = await fetch(`${getApiBaseUrl()}/api/process`, {
    method: "POST",
    body: formData,
  })

  if (!response.ok) {
    throw new Error(await parseError(response))
  }

  return response.json() as Promise<ItemRecord>
}

export async function testAIConnectivity(config: AIConfig): Promise<AIConnectivityResult> {
  const response = await fetch(`${getApiBaseUrl()}/api/ai-connectivity-test`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ config }),
  })

  if (!response.ok) {
    throw new Error(await parseError(response))
  }

  return response.json() as Promise<AIConnectivityResult>
}

async function consumeNDJSONStream(response: Response, onEvent: (event: StreamEvent) => void) {
  if (!response.ok) {
    throw new Error(await parseError(response))
  }
  if (!response.body) {
    throw new Error("Streaming response body is unavailable")
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ""

  while (true) {
    const { done, value } = await reader.read()
    if (done) {
      break
    }

    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split("\n")
    buffer = lines.pop() ?? ""

    for (const line of lines) {
      const trimmed = line.trim()
      if (!trimmed) {
        continue
      }
      onEvent(JSON.parse(trimmed) as StreamEvent)
    }
  }

  const finalLine = buffer.trim()
  if (finalLine) {
    onEvent(JSON.parse(finalLine) as StreamEvent)
  }
}

export async function streamTranscription(itemId: string, config: AIConfig, onEvent: (event: StreamEvent) => void) {
  const response = await fetch(`${getApiBaseUrl()}/api/items/${itemId}/ai-transcribe-stream`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ config }),
  })

  return consumeNDJSONStream(response, onEvent)
}

export async function streamMarkdown(
  itemId: string,
  payload: { config: AIConfig; transcript: string; tags: string[] },
  onEvent: (event: StreamEvent) => void
) {
  const response = await fetch(`${getApiBaseUrl()}/api/items/${itemId}/ai-markdown-stream`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  })

  return consumeNDJSONStream(response, onEvent)
}

export async function switchAudioTrack(itemId: string, trackIndex: number) {
  const response = await fetch(`${getApiBaseUrl()}/api/items/${itemId}/audio-track`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ trackIndex }),
  })

  if (!response.ok) {
    throw new Error(await parseError(response))
  }

  return response.json() as Promise<ItemRecord>
}

export async function updateTags(itemId: string, tags: string[]) {
  const response = await fetch(`${getApiBaseUrl()}/api/items/${itemId}/tags`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ tags }),
  })

  if (!response.ok) {
    throw new Error(await parseError(response))
  }

  return response.json() as Promise<ItemRecord>
}

export async function updateDocument(itemId: string, payload: { transcript: string; markdown: string; tags: string[] }) {
  const response = await fetch(`${getApiBaseUrl()}/api/items/${itemId}/document`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  })

  if (!response.ok) {
    throw new Error(await parseError(response))
  }

  return response.json() as Promise<ItemRecord>
}

export function exportItemUrl(itemId: string, format: "json" | "markdown") {
  return `${getApiBaseUrl()}/api/items/${itemId}/export?format=${format}`
}


