import { useState } from 'react'
import type { CaptureEngine, CaptureTag, SidebarState } from '../../../shared/types'
import type { ChoiceKind } from '../../../shared/vision-types'

interface M0DiagTabProps {
  state: SidebarState
}

const ENGINE_LABELS: Record<CaptureEngine, string> = {
  'wgc-window': 'WGC 窗口 (推荐)',
  'wgc-screen': 'WGC 屏幕裁剪',
  'native-window': 'Native 窗口',
  'native-monitor': 'Native 显示器裁剪'
}

const TAG_OPTIONS: Array<{ value: CaptureTag; label: string }> = [
  { value: 'prep', label: '1. 常规备战界面 (prep)' },
  { value: 'augment', label: '2. 强化符文 3 选 1 (augment)' },
  { value: 'armory', label: '3. 神器/光明选择 (armory)' },
  { value: 'ensemble', label: '4. 阵容规划器-合奏 (ensemble)' },
  { value: 'verify', label: '通用 M0 验证 (verify)' }
]

export function M0DiagTab({ state }: M0DiagTabProps) {
  const [filterInput, setFilterInput] = useState(state.targetProcessFilter)
  const [busy, setBusy] = useState(false)
  const [simKind, setSimKind] = useState<ChoiceKind>('augment')
  const [simInputs, setSimInputs] = useState<string>('高级货款+, 闪若金麟, 志存高远')
  const target = state.targetWindow

  const handleCapture = async (engine: CaptureEngine) => {
    setBusy(true)
    try {
      await window.tftApi.runCapture({ engine, tag: state.selectedTag, saveToDisk: true })
    } finally {
      setBusy(false)
    }
  }

  const handleBenchmark = async () => {
    setBusy(true)
    try {
      await window.tftApi.runBenchmark(state.selectedTag)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="tab-stack">
      {/* 1. Target Process Status */}
      <section className="card">
        <div className="card-title">
          <span>目标游戏窗口追踪</span>
          <span className={`badge ${target.attached ? 'badge-ok' : 'badge-warn'}`}>
            {target.attached ? '已附着' : '等待中'}
          </span>
        </div>

        <div className="kv-grid">
          <span>目标进程</span>
          <span className="mono">{target.attached ? target.processName : state.targetProcessFilter}</span>
          <span>PID / HWND</span>
          <span className="mono">{target.attached ? `${target.pid} / ${target.hwnd}` : '—'}</span>
          <span>物理矩形</span>
          <span className="mono">
            {target.attached
              ? `${target.physicalBounds.width}×${target.physicalBounds.height} @ (${target.physicalBounds.x}, ${target.physicalBounds.y})`
              : '—'}
          </span>
          <span>状态</span>
          <span>
            {target.attached
              ? `${target.isFocused ? '前台聚焦' : '后台失焦'}${target.isMinimized ? ' · 已最小化' : ''}`
              : '未检测到目标进程'}
          </span>
        </div>

        <div className="row-inline">
          <input
            className="text-input"
            value={filterInput}
            onChange={(e) => setFilterInput(e.target.value)}
            placeholder="进程名或窗口标题，默认 TFTTencentClient-Win64-Shipping.exe"
          />
          <button
            className="btn-secondary"
            onClick={() => void window.tftApi.setTargetFilter(filterInput)}
          >
            应用
          </button>
        </div>

        <div className="row-inline">
          <select
            className="select-input"
            value=""
            onChange={(e) => {
              if (!e.target.value) return
              setFilterInput(e.target.value)
              void window.tftApi.setTargetFilter(e.target.value)
            }}
          >
            <option value="">临时选择其他桌面窗口做干跑测试...</option>
            <option value="TFTTencentClient-Win64-Shipping.exe">
              恢复默认：TFTTencentClient-Win64-Shipping.exe
            </option>
            {state.availableWindows.map((w) => (
              <option key={w.hwnd} value={w.processName || w.title}>
                [{w.processName}] {w.title.slice(0, 26)} ({w.bounds.width}×{w.bounds.height})
              </option>
            ))}
          </select>
          <button
            className="btn-secondary"
            onClick={() => void window.tftApi.refreshWindows()}
          >
            刷新
          </button>
        </div>
      </section>

      {/* 2. Capture Engine Verification */}
      <section className="card">
        <div className="card-title">
          <span>截屏引擎验证 (ACE / 黑屏检测)</span>
          <button className="btn-primary" disabled={busy} onClick={handleBenchmark}>
            {busy ? '测试中...' : '一键全测 (4引擎)'}
          </button>
        </div>

        <div className="engine-grid">
          {(Object.keys(ENGINE_LABELS) as CaptureEngine[]).map((eng) => (
            <button
              key={eng}
              className={`btn-engine ${state.preferredEngine === eng ? 'active' : ''}`}
              disabled={busy}
              onClick={() => {
                void window.tftApi.setCapturePrefs({ preferredEngine: eng })
                void handleCapture(eng)
              }}
            >
              {ENGINE_LABELS[eng]}
            </button>
          ))}
        </div>

        {state.benchmarkResults.length > 0 && (
          <table className="bench-table">
            <thead>
              <tr>
                <th>引擎</th>
                <th>分辨率</th>
                <th>耗时</th>
                <th>亮度</th>
                <th>判定</th>
              </tr>
            </thead>
            <tbody>
              {state.benchmarkResults.map((r) => (
                <tr key={r.engine}>
                  <td className="mono">{r.engine}</td>
                  <td className="mono">
                    {r.diagnostics ? `${r.diagnostics.width}×${r.diagnostics.height}` : '—'}
                  </td>
                  <td className="mono">
                    {r.diagnostics ? `${r.diagnostics.latencyMs}ms` : '—'}
                  </td>
                  <td className="mono">
                    {r.diagnostics ? r.diagnostics.meanLuminance.toFixed(1) : '—'}
                  </td>
                  <td>
                    {!r.ok ? (
                      <span className="status-err" title={r.error}>
                        失败
                      </span>
                    ) : r.diagnostics?.isLikelyBlack ? (
                      <span className="status-err">疑似黑屏</span>
                    ) : (
                      <span className="status-ok">正常</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {/* 3. Baseline Screenshot Collector */}
      <section className="card">
        <div className="card-title">
          <span>M2/M3 基准截图采集</span>
          <button
            className="btn-ghost-sm"
            onClick={() => void window.tftApi.openCapturesDir()}
          >
            打开目录
          </button>
        </div>

        <div className="row-inline">
          <select
            className="select-input"
            value={state.selectedTag}
            onChange={(e) =>
              void window.tftApi.setCapturePrefs({
                selectedTag: e.target.value as CaptureTag
              })
            }
          >
            {TAG_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
          <button
            className="btn-primary"
            disabled={busy}
            onClick={() => void handleCapture(state.preferredEngine)}
          >
            截图保存
          </button>
        </div>
        <p className="hint-line">
          局内按 <kbd>Ctrl+Shift+S</kbd> 存纯净游戏原图（用于 OCR 标定）；按{' '}
          <kbd>Ctrl+Shift+P</kbd> 存<strong>演示截图（含插件侧边栏与悬浮评级）</strong>用于 README 展示。
        </p>

        <div className="row-inline">
          <button
            className="btn-primary"
            style={{ flex: 1 }}
            disabled={busy}
            onClick={async () => {
              setBusy(true)
              try {
                await window.tftApi.captureShowcase()
              } finally {
                setBusy(false)
              }
            }}
          >
            📷 保存 README 演示截图（含插件与评级 · Ctrl+Shift+P）
          </button>
        </div>

        {state.lastCapture && (
          <div className="preview-box">
            {state.lastCapture.ok && state.lastCapture.previewDataUrl ? (
              <>
                <img
                  className="preview-img"
                  src={state.lastCapture.previewDataUrl}
                  alt="最新截图预览"
                />
                <div className="preview-meta">
                  <span>
                    [{state.lastCapture.engine}] {state.lastCapture.diagnostics?.width}×
                    {state.lastCapture.diagnostics?.height} ·{' '}
                    {state.lastCapture.diagnostics?.latencyMs}ms · 亮度{' '}
                    {state.lastCapture.diagnostics?.meanLuminance}
                  </span>
                  <span
                    className={
                      state.lastCapture.diagnostics?.isLikelyBlack ? 'status-err' : 'status-ok'
                    }
                  >
                    {state.lastCapture.diagnostics?.isLikelyBlack ? '疑似黑屏' : '画面正常'}
                  </span>
                </div>
              </>
            ) : (
              <div className="error-box">
                [{state.lastCapture.engine}] {state.lastCapture.error}
              </div>
            )}
          </div>
        )}
      </section>

      {/* 4. Overlay & Live Vision Controls */}
      <section className="card">
        <div className="card-title">
          <span>自动视觉识别 & 透明叠加层</span>
          <div className="row-inline">
            <span
              className={`badge ${
                state.livePerception.itemTemplatesReady ? 'badge-ok' : 'badge-warn'
              }`}
            >
              {state.livePerception.itemTemplatesReady ? '装备模板就绪' : '加载模板...'}
            </span>
            <span className={`badge ${state.ocrReady ? 'badge-ok' : 'badge-warn'}`}>
              {state.ocrReady ? 'OCR 就绪' : 'OCR 加载...'}
            </span>
          </div>
        </div>
        <label className="toggle-row">
          <input
            type="checkbox"
            checked={state.autoVisionEnabled}
            onChange={(e) => void window.tftApi.setAutoVision(e.target.checked)}
          />
          <span>自动识别海克斯 / 武器库 / 装备栏 / 商店购入 / 左侧羁绊栏</span>
        </label>
        <label className="toggle-row">
          <input
            type="checkbox"
            checked={state.showStatusPill}
            onChange={(e) =>
              void window.tftApi.setOverlayOptions({ showStatusPill: e.target.checked })
            }
          />
          <span>显示左上角附着状态提示条（默认关闭）</span>
        </label>
        <label className="toggle-row">
          <input
            type="checkbox"
            checked={state.showDemoBadges}
            onChange={(e) =>
              void window.tftApi.setOverlayOptions({ showDemoBadges: e.target.checked })
            }
          />
          <span>显示符文评级示例标签（无真实识别时用于对齐验证）</span>
        </label>
        <label className="toggle-row">
          <input
            type="checkbox"
            checked={state.showRoiDebug}
            onChange={(e) =>
              void window.tftApi.setOverlayOptions({ showRoiDebug: e.target.checked })
            }
          />
          <span>
            显示全分辨率锚点 ROI 调试框 (<kbd>Ctrl+Shift+D</kbd>)
          </span>
        </label>
        <label className="toggle-row">
          <input
            type="checkbox"
            checked={state.allowExternalScreenshot}
            onChange={(e) =>
              void window.tftApi.setOverlayOptions({
                allowExternalScreenshot: e.target.checked
              })
            }
          />
          <span>允许外部工具（PixPin / Win+Shift+S）截到插件（截完建议关回防遮挡 OCR）</span>
        </label>
        <label className="toggle-row">
          <input
            type="checkbox"
            checked={state.keepOverlayInStandby}
            onChange={(e) =>
              void window.tftApi.setOverlayOptions({
                keepOverlayInStandby: e.target.checked
              })
            }
          />
          <span>未启动/失焦时仍保留叠加层（桌面调试用）</span>
        </label>
      </section>

      {/* 4.5 M2 Choice Overlay Simulator (Test OCR Fuzzy Matching + Floating Badges) */}
      <section className="card">
        <div className="card-title">
          <span>M2 选择界面悬浮评级测试</span>
          {state.activeChoice && (
            <button
              className="btn-ghost-sm"
              onClick={() => void window.tftApi.clearChoiceOverlay()}
            >
              隐藏标签
            </button>
          )}
        </div>
        <div className="seg-group">
          <button
            className={`seg-btn ${simKind === 'augment' ? 'active' : ''}`}
            onClick={() => {
              setSimKind('augment')
              setSimInputs('高级货款+, 闪若金麟, 志存高远')
            }}
          >
            模拟符文 3 选 1
          </button>
          <button
            className={`seg-btn ${simKind === 'armory' ? 'active' : ''}`}
            onClick={() => {
              setSimKind('armory')
              setSimInputs('黎明圣盾, 无尽之刀, 法师纹章, 光明版适应性头盔')
            }}
          >
            模拟神器/光明 4 选 1
          </button>
        </div>
        <div className="row-inline">
          <input
            className="text-input"
            value={simInputs}
            onChange={(e) => setSimInputs(e.target.value)}
            placeholder="逗号分隔 3-4 个名称（可故意输错字测模糊纠错）"
          />
          <button
            className="btn-primary"
            onClick={() => {
              const rawTexts = simInputs
                .split(/[,，]/)
                .map((s) => s.trim())
                .filter(Boolean)
              if (rawTexts.length > 0) {
                void window.tftApi.evaluateChoiceOverlay({
                  kind: simKind,
                  rawTexts
                })
              }
            }}
          >
            弹出叠加标签
          </button>
        </div>
        <p className="hint-line">
          例如输入错别字「高级货款+」「无尽之刀」，可验证 M2 词表模糊纠错、目标阵容星标及屏幕正上方穿透渲染。
        </p>
      </section>

      {/* 5. Config Sanity */}
      <section className="card card-compact">
        <div className="card-title">
          <span>配置状态</span>
          <span className="badge badge-ok">{state.unlocksCount} 条 S19 解锁规则</span>
        </div>
        <p className="hint-line">{state.smeechRuleText}</p>
      </section>
    </div>
  )
}
