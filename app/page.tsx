import { ArrowRight, CheckCircle2, Sparkles, Wand2 } from "lucide-react"
import { Button } from "@/components/ui/button"

const capabilityCards = [
  {
    id: "01",
    title: "极速上传",
    description: "本地音视频快速接入，进入工作台后即可开始处理。",
    tag: "Local Media",
    span: "sm:col-span-2 xl:col-span-1",
  },
  {
    id: "02",
    title: "智能转写",
    description: "AI 流式识别音频内容，持续输出可编辑文本。",
    tag: "Streaming AI",
    span: "xl:translate-y-8",
  },
  {
    id: "03",
    title: "深度总结",
    description: "将转写内容整理为结构化 Markdown 笔记与摘要。",
    tag: "Markdown Notes",
    span: "xl:-translate-y-3",
  },
  {
    id: "04",
    title: "长文拆解",
    description: "长音频自动分段处理，降低超长内容转写压力。",
    tag: "Chunk Pipeline",
    span: "sm:col-span-2 xl:col-span-1",
  },
  {
    id: "05",
    title: "实时预览",
    description: "边修改边查看文档效果，内容状态始终可见。",
    tag: "Live Preview",
    span: "xl:translate-y-10",
  },
  {
    id: "06",
    title: "多端导出",
    description: "支持 Markdown 与 JSON 导出，方便归档和流转。",
    tag: "Export Ready",
    span: "xl:-translate-y-2",
  },
]

const workflowSteps = [
  "上传音视频",
  "AI 流式转写",
  "整理为 Markdown",
  "实时预览与导出",
]

const overviewStats = [
  { label: "处理流程", value: "6 大能力" },
  { label: "文档产出", value: "Markdown / JSON" },
  { label: "工作方式", value: "独立 Studio" },
]

export default function Home() {
  return (
    <div className="min-h-screen overflow-hidden bg-[radial-gradient(circle_at_top,_rgba(34,211,238,0.16),_transparent_24%),linear-gradient(180deg,_#0f172a_0%,_#020617_100%)] text-foreground">
      <div className="pointer-events-none absolute inset-x-0 top-0 h-[36rem] bg-[radial-gradient(circle_at_18%_16%,rgba(34,211,238,0.16),transparent_35%),radial-gradient(circle_at_82%_10%,rgba(56,189,248,0.14),transparent_30%)]" />

      <header className="sticky top-0 z-20 border-b border-white/10 bg-slate-950/75 backdrop-blur-xl">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-4 sm:px-6 lg:px-8">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-cyan-400/15 text-cyan-300 shadow-[0_0_40px_rgba(34,211,238,0.2)]">
              <Wand2 className="h-5 w-5" />
            </div>
            <div>
              <div className="text-sm font-medium uppercase tracking-[0.28em] text-cyan-300/80">AI TRANSLATE STUDIO</div>
              <div className="text-lg font-semibold text-white">音视频智能工作台</div>
            </div>
          </div>

          <a href="/studio">
            <Button className="bg-cyan-400 text-slate-950 shadow-[0_0_28px_rgba(34,211,238,0.28)] transition hover:scale-[1.02] hover:bg-cyan-300">
              立即体验
            </Button>
          </a>
        </div>
      </header>

      <main className="relative">
        <section className="mx-auto grid max-w-7xl gap-12 px-4 pb-16 pt-14 sm:px-6 lg:grid-cols-[1.02fr_0.98fr] lg:px-8 lg:pb-24 lg:pt-20">
          <div className="space-y-8">
            <div className="inline-flex items-center gap-2 rounded-full border border-cyan-400/20 bg-cyan-400/10 px-4 py-2 text-sm text-cyan-200">
              <Sparkles className="h-4 w-4" />
              落地页只展示能力概览，工作台独立承载处理流程
            </div>

            <div className="space-y-6">
              <h1 className="max-w-4xl bg-gradient-to-r from-cyan-100 via-cyan-300 to-sky-500 bg-clip-text text-5xl font-extrabold leading-tight tracking-tight text-transparent sm:text-6xl lg:text-7xl">
                音视频，变知识。
              </h1>
              <p className="max-w-2xl text-lg leading-8 text-slate-300 sm:text-xl">
                AI 驱动的全流程转写与总结，让信息获取快人一步。
              </p>
            </div>

            <div className="flex flex-wrap gap-3">
              <a href="/studio">
                <Button
                  size="lg"
                  className="bg-cyan-400 px-6 text-slate-950 shadow-[0_0_36px_rgba(34,211,238,0.28)] transition hover:scale-[1.02] hover:bg-cyan-300"
                >
                  立即体验
                  <ArrowRight className="ml-2 h-4 w-4" />
                </Button>
              </a>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              {overviewStats.map((item) => (
                <div
                  key={item.label}
                  className="rounded-[1.6rem] border border-white/10 bg-[linear-gradient(180deg,rgba(255,255,255,0.07)_0%,rgba(255,255,255,0.03)_100%)] px-5 py-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] backdrop-blur"
                >
                  <div className="text-xs uppercase tracking-[0.24em] text-slate-400">{item.label}</div>
                  <div className="mt-3 text-lg font-semibold text-white">{item.value}</div>
                </div>
              ))}
            </div>

            <div className="rounded-[2rem] border border-white/10 bg-[linear-gradient(180deg,rgba(15,23,42,0.72)_0%,rgba(2,6,23,0.92)_100%)] p-6 shadow-[0_24px_70px_rgba(2,8,23,0.28)]">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="text-sm uppercase tracking-[0.24em] text-cyan-300/70">Workflow</div>
                  <div className="mt-2 text-2xl font-semibold text-white">从素材到知识文档</div>
                </div>
                <div className="hidden rounded-full border border-cyan-300/20 bg-cyan-400/10 px-4 py-2 text-sm text-cyan-200 md:block">
                  Landing → Studio
                </div>
              </div>

              <div className="mt-6 grid gap-3 md:grid-cols-2">
                {workflowSteps.map((step, index) => (
                  <div
                    key={step}
                    className="flex items-center gap-4 rounded-[1.4rem] border border-white/8 bg-white/5 px-4 py-4 text-slate-200"
                  >
                    <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-cyan-400/10 text-sm font-semibold text-cyan-300 ring-1 ring-cyan-300/10">
                      0{index + 1}
                    </div>
                    <div className="text-sm leading-6 text-slate-200">{step}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="relative rounded-[2rem] border border-white/10 bg-white/5 p-6 shadow-[0_30px_90px_rgba(8,47,73,0.34)] backdrop-blur-xl sm:p-7">
            <div className="pointer-events-none absolute inset-0 rounded-[2rem] bg-[radial-gradient(circle_at_top_right,rgba(34,211,238,0.12),transparent_22%)]" />

            <div className="relative mb-6 flex items-center justify-between">
              <div>
                <div className="text-sm uppercase tracking-[0.24em] text-cyan-300/70">Feature List</div>
                <div className="mt-2 text-2xl font-semibold text-white">六项核心能力</div>
              </div>
              <div className="hidden h-12 w-12 items-center justify-center rounded-2xl border border-cyan-300/20 bg-cyan-400/10 text-cyan-300 shadow-[0_0_24px_rgba(34,211,238,0.16)] sm:flex">
                <Sparkles className="h-5 w-5" />
              </div>
            </div>

            <div className="relative grid gap-5 sm:grid-cols-2 xl:grid-cols-2 xl:gap-6">
              {capabilityCards.map((item) => (
                <div
                  key={item.title}
                  className={`group relative overflow-hidden rounded-[1.6rem] border border-white/10 bg-[linear-gradient(180deg,rgba(15,23,42,0.92)_0%,rgba(2,6,23,0.98)_100%)] p-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_18px_40px_rgba(2,8,23,0.28)] transition duration-300 hover:-translate-y-1 hover:border-cyan-300/35 hover:shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_28px_60px_rgba(8,47,73,0.32)] ${item.span}`}
                >
                  <div className="pointer-events-none absolute inset-0 opacity-0 transition duration-300 group-hover:opacity-100">
                    <div className="absolute -right-10 -top-10 h-28 w-28 rounded-full bg-cyan-400/12 blur-3xl" />
                  </div>

                  <div className="relative flex items-start justify-between">
                    <div className="text-xs font-semibold tracking-[0.28em] text-cyan-300/60">{item.id}</div>
                    <div className="h-2.5 w-2.5 rounded-full bg-cyan-300 shadow-[0_0_12px_rgba(103,232,249,0.8)]" />
                  </div>

                  <div className="relative mt-5 flex h-12 w-12 items-center justify-center rounded-2xl bg-cyan-400/10 text-cyan-300 ring-1 ring-cyan-300/10">
                    <CheckCircle2 className="h-5 w-5" />
                  </div>

                  <div className="relative mt-5 space-y-3">
                    <h2 className="text-lg font-semibold text-white">{item.title}</h2>
                    <p className="text-sm leading-7 text-slate-300">{item.description}</p>
                  </div>

                  <div className="relative mt-6 flex items-center justify-between border-t border-white/8 pt-4">
                    <span className="rounded-full border border-white/10 bg-white/5 px-3 py-1 text-[11px] uppercase tracking-[0.24em] text-slate-300">
                      {item.tag}
                    </span>
                    <ArrowRight className="h-4 w-4 text-cyan-300/70 transition group-hover:translate-x-0.5 group-hover:text-cyan-200" />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>
      </main>
    </div>
  )
}
