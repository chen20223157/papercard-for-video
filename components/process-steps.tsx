"use client"

import { Check, FileText, Loader2, Music, Video } from "lucide-react"
import { cn } from "@/lib/utils"

export type ProcessStep = "idle" | "uploading" | "extracting" | "transcribing" | "complete"

interface ProcessStepsProps {
  currentStep: ProcessStep
}

const steps = [
  {
    id: "uploading",
    label: "上传视频",
    description: "上传您的视频文件",
    icon: Video,
  },
  {
    id: "extracting",
    label: "提取音频",
    description: "从视频中提取音频轨道",
    icon: Music,
  },
  {
    id: "transcribing",
    label: "AI 转录",
    description: "使用 AI 将语音转换为文字",
    icon: FileText,
  },
] as const

export function ProcessSteps({ currentStep }: ProcessStepsProps) {
  const getStepStatus = (stepId: string) => {
    const stepOrder = ["idle", "uploading", "extracting", "transcribing", "complete"]
    const currentIndex = stepOrder.indexOf(currentStep)
    const stepIndex = stepOrder.indexOf(stepId)

    if (currentStep === "complete") return "complete"
    if (stepIndex < currentIndex) return "complete"
    if (stepIndex === currentIndex) return "active"
    return "pending"
  }

  return (
    <div className="flex flex-col items-start justify-between gap-4 md:flex-row md:items-center md:gap-8">
      {steps.map((step, index) => {
        const status = getStepStatus(step.id)
        const Icon = step.icon

        return (
          <div key={step.id} className="flex flex-1 items-center gap-4">
            <div className="flex items-center gap-4">
              <div
                className={cn(
                  "flex h-14 w-14 items-center justify-center rounded-xl transition-all duration-500",
                  status === "complete" && "bg-primary text-primary-foreground",
                  status === "active" && "border-2 border-primary bg-primary/20 text-primary",
                  status === "pending" && "bg-secondary text-muted-foreground"
                )}
              >
                {status === "complete" ? (
                  <Check className="h-6 w-6" />
                ) : status === "active" ? (
                  <Loader2 className="h-6 w-6 animate-spin" />
                ) : (
                  <Icon className="h-6 w-6" />
                )}
              </div>

              <div className="text-left">
                <p className={cn("font-semibold transition-colors", status === "active" ? "text-primary" : "text-foreground")}>
                  {step.label}
                </p>
                <p className="text-sm text-muted-foreground">{step.description}</p>
              </div>
            </div>

            {index < steps.length - 1 && (
              <div
                className={cn(
                  "hidden h-0.5 min-w-12 flex-1 transition-colors duration-500 md:block",
                  status === "complete" ? "bg-primary" : "bg-border"
                )}
              />
            )}
          </div>
        )
      })}
    </div>
  )
}
