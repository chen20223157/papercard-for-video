"use client"

import { useCallback, useState } from "react"
import { Upload, Video } from "lucide-react"
import { cn } from "@/lib/utils"

interface VideoUploaderProps {
  onFileSelect: (file: File) => void
  isProcessing: boolean
}

export function VideoUploader({ onFileSelect, isProcessing }: VideoUploaderProps) {
  const [isDragging, setIsDragging] = useState(false)
  const [selectedFile, setSelectedFile] = useState<File | null>(null)

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    setIsDragging(true)
  }, [])

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    setIsDragging(false)
  }, [])

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    setIsDragging(false)
    const file = e.dataTransfer.files[0]
    if (file && file.type.startsWith("video/")) {
      setSelectedFile(file)
      onFileSelect(file)
    }
  }, [onFileSelect])

  const handleFileSelect = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (file) {
      setSelectedFile(file)
      onFileSelect(file)
    }
  }, [onFileSelect])

  return (
    <div
      className={cn(
        "relative cursor-pointer rounded-xl border-2 border-dashed p-12 transition-all duration-300",
        isDragging ? "scale-[1.02] border-primary bg-primary/10" : "border-border hover:border-primary/50 hover:bg-card/50",
        isProcessing && "pointer-events-none opacity-50"
      )}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <input
        type="file"
        accept="video/*"
        onChange={handleFileSelect}
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
        disabled={isProcessing}
      />

      <div className="flex flex-col items-center gap-4 text-center">
        <div
          className={cn(
            "flex h-20 w-20 items-center justify-center rounded-2xl transition-colors",
            isDragging ? "bg-primary text-primary-foreground" : "bg-secondary"
          )}
        >
          {selectedFile ? <Video className="h-10 w-10" /> : <Upload className="h-10 w-10" />}
        </div>

        {selectedFile ? (
          <div className="space-y-2">
            <p className="text-lg font-medium text-foreground">{selectedFile.name}</p>
            <p className="text-sm text-muted-foreground">{(selectedFile.size / 1024 / 1024).toFixed(2)} MB</p>
          </div>
        ) : (
          <div className="space-y-2">
            <p className="text-lg font-medium text-foreground">拖放视频文件到这里</p>
            <p className="text-sm text-muted-foreground">或点击选择文件，支持 MP4、MOV、AVI、WebM 格式</p>
          </div>
        )}
      </div>
    </div>
  )
}
