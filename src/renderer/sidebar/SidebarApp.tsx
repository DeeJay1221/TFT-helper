import { useEffect, useRef, useState } from 'react'
import type { DataSnapshot } from '../../shared/data-types'
import type { RankPreset, SidebarState } from '../../shared/types'
import { AugmentIcon, AugmentSvgFilters } from './components/AugmentIcon'
import { AugmentsTab } from './components/AugmentsTab'
import { CompsTab } from './components/CompsTab'
import { ItemsTab } from './components/ItemsTab'
import { M0DiagTab } from './components/M0DiagTab'
import { RecommendTab } from './components/RecommendTab'
import { SmeechPlannerTab } from './components/SmeechPlannerTab'

type TabKey = 'comps' | 'recommend' | 'smeech' | 'augments' | 'items' | 'm0'

export function SidebarApp() {
  const [state, setState] = useState<SidebarState | null>(null)
  const [snapshot, setSnapshot] = useState<DataSnapshot | null>(null)
  const [activeTab, setActiveTab] = useState<TabKey>('comps')
  const bodyRef = useRef<HTMLDivElement | null>(null)
  const savedScrollTopRef = useRef<number>(0)

  useEffect(() => {
    if (!state) return
    if (state.expanded && bodyRef.current) {
      bodyRef.current.scrollTop = savedScrollTopRef.current
    }
  }, [state?.expanded])

  useEffect(() => {
    let active = true
    Promise.all([window.tftApi.getSidebarState(), window.tftApi.getDataSnapshot()]).then(
      ([initialState, initialSnap]) => {
        if (!active) return
        setState(initialState)
        setSnapshot(initialSnap)
      }
    )

    const off = window.tftApi.onSidebarStateChanged((next) => {
      setState((prev) => {
        if (
          next.snapshotStatus.fetchedAt &&
          next.snapshotStatus.fetchedAt !== prev?.snapshotStatus.fetchedAt
        ) {
          void window.tftApi.getDataSnapshot().then((s) => {
            if (active && s) setSnapshot(s)
          })
        }
        return next
      })
    })

    return () => {
      active = false
      off()
    }
  }, [])

  if (!state) {
    return null
  }

  const handleSetTargetComp = (clusterId: string | null) => {
    void window.tftApi.setTargetComp(clusterId)
  }

  const handleChangeRankPreset = (preset: RankPreset) => {
    void window.tftApi.setRankPreset(preset)
  }

  const handleRefresh = () => {
    void window.tftApi.refreshSnapshot()
  }

  return (
    <>
      {!state.expanded && (
        <div className="collapsed-strip">
          <span className={`strip-dot ${state.targetWindow.attached ? 'ok' : 'wait'}`} />
          <span className="strip-text">TFT</span>
          <span className="strip-hint">Alt+Q</span>
        </div>
      )}

      {/* Keep sidebar-shell mounted when collapsed so current tab, comp detail page, and filters are preserved */}
      <div
        className="sidebar-shell"
        style={{ display: state.expanded ? 'flex' : 'none' }}
      >
      <AugmentSvgFilters />
      <header className="sidebar-header">
        <div>
          <h1>TFT Helper · S19</h1>
          <p className="subtitle">
            {state.targetWindow.attached
              ? `已附着 ${state.targetWindow.processName}（离线只读）`
              : '待机中 · MetaTFT 中文快照'}
          </p>
        </div>
        <div className="row-inline">
          <button
            className={`btn-ghost ${activeTab === 'm0' ? 'btn-ghost-active' : ''}`}
            onClick={() => setActiveTab(activeTab === 'm0' ? 'comps' : 'm0')}
            title="M0/M2 截屏与叠加层诊断台"
          >
            ⚙ 诊断
          </button>
          <button
            className="btn-ghost"
            onClick={() => void window.tftApi.toggleSidebar(false)}
            title="收起 (Alt+Q)"
          >
            收起
          </button>
          <button
            className="btn-ghost"
            onClick={() => void window.tftApi.quitApp()}
            title="退出程序"
          >
            退出
          </button>
        </div>
      </header>

      {/* Main 5 Navigation Tabs */}
      <nav className="nav-tabs nav-tabs-5">
        <button
          className={`nav-tab ${activeTab === 'comps' ? 'active' : ''}`}
          onClick={() => setActiveTab('comps')}
        >
          热门阵容
        </button>
        <button
          className={`nav-tab ${activeTab === 'recommend' ? 'active' : ''}`}
          onClick={() => setActiveTab('recommend')}
        >
          智能推荐
        </button>
        <button
          className={`nav-tab ${activeTab === 'smeech' ? 'active' : ''}`}
          onClick={() => setActiveTab('smeech')}
        >
          史密奇
        </button>
        <button
          className={`nav-tab ${activeTab === 'augments' ? 'active' : ''}`}
          onClick={() => setActiveTab('augments')}
        >
          符文榜
        </button>
        <button
          className={`nav-tab ${activeTab === 'items' ? 'active' : ''}`}
          onClick={() => setActiveTab('items')}
        >
          装备榜
        </button>
      </nav>

      <div
        className="sidebar-body"
        ref={bodyRef}
        onScroll={(e) => {
          if (state.expanded) {
            savedScrollTopRef.current = e.currentTarget.scrollTop
          }
        }}
      >
        {/* Live Choice Comparison Card (synced with Overlay when Augment/Armory detected or simulated) */}
        {state.activeChoice && (
          <section className="card card-choice-live">
            <div className="card-title">
              <span>
                当前{state.activeChoice.kind === 'augment' ? '强化符文' : '装备武器库'}对比 (
                {state.activeChoice.stageLabel})
              </span>
              <button
                className="btn-ghost-sm"
                onClick={() => void window.tftApi.clearChoiceOverlay()}
              >
                关闭
              </button>
            </div>
            <div className="choice-live-list">
              {state.activeChoice.badges.map((b) => (
                <div
                  key={b.slotIndex}
                  className={`choice-live-row ${b.isLowSample ? 'rank-dim' : ''} ${
                    b.isBestPick ? 'choice-best-row' : ''
                  }`}
                >
                  <span className={`tier-badge tier-${b.tier}`}>
                    {b.tier === 'LOW_SAMPLE' ? '低' : b.tier === 'UNRANKED' ? '?' : b.tier}
                  </span>
                  {b.iconUrl &&
                    (b.kind === 'augment' ? (
                      <AugmentIcon src={b.iconUrl} alt={b.name} rarity={b.rarity} size="sm" />
                    ) : (
                      <img className="item-icon-md" src={b.iconUrl} alt={b.name} />
                    ))}
                  <div className="rank-info">
                    <div className="rank-name-line">
                      {b.isBestPick && <span className="best-tag">首选</span>}
                      <span className="rank-name">{b.name}</span>
                      {b.targetBadge && <span className="star-tag">{b.targetBadge}</span>}
                    </div>
                    <div className="rank-sub mono">
                      {b.compAvgPlacement !== null && b.compAvgPlacement !== undefined
                        ? `本阵容均名 ${b.compAvgPlacement.toFixed(2)} · `
                        : ''}
                      {b.avgPlacement !== null ? `全局 ${b.avgPlacement.toFixed(2)}` : '分级参考'}
                      {b.top4Rate !== null ? ` · 前4 ${(b.top4Rate * 100).toFixed(1)}%` : ''}
                      {b.sampleCount ? ` · ${b.sampleCount.toLocaleString()}场` : ''}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        <div style={{ display: activeTab === 'comps' ? 'block' : 'none' }}>
          <CompsTab
            snapshot={snapshot}
            loading={state.snapshotStatus.loading}
            lastError={state.snapshotStatus.lastError}
            rankPreset={state.rankPreset}
            targetCompId={state.targetCompId}
            onSetTargetComp={handleSetTargetComp}
            onChangeRankPreset={handleChangeRankPreset}
            onRefresh={handleRefresh}
          />
        </div>
        {activeTab === 'recommend' && (
          <RecommendTab
            snapshot={snapshot}
            plannerState={state.plannerState}
            livePerception={state.livePerception}
            targetCompId={state.targetCompId}
            refreshNonce={state.recommendRefreshNonce}
            onSetTargetComp={handleSetTargetComp}
          />
        )}
        {activeTab === 'smeech' && (
          <SmeechPlannerTab
            snapshot={snapshot}
            targetCompId={state.targetCompId}
            plannerState={state.plannerState}
            livePerception={state.livePerception}
          />
        )}
        {activeTab === 'augments' && (
          <AugmentsTab snapshot={snapshot} targetCompId={state.targetCompId} />
        )}
        {activeTab === 'items' && (
          <ItemsTab snapshot={snapshot} targetCompId={state.targetCompId} />
        )}
        {activeTab === 'm0' && <M0DiagTab state={state} />}
      </div>
    </div>
    </>
  )
}
