import { useEffect, useState } from 'react';
import { useStore, setScreen, undo, redo, retrySave, type Screen } from '../store';
import { ENV } from '../env';
import { Start } from './Start';
import { PlanScreen } from './Plan';
import { AssetsScreen } from './Assets';
import { CutScreen } from './CutEditor';
import { ComposeScreen } from './Compose';
import { OutputScreen } from './Output';
import { MoreScreen } from './More';
import { setAskHook, Dialog } from './common';

const TABS_A: { id: Screen; label: string; ico: string }[] = [
  { id: 'plan', label: '企画', ico: '◎' },
  { id: 'assets', label: '素材', ico: '▣' },
  { id: 'cut', label: 'カット', ico: '▶' },
  { id: 'output', label: '出力', ico: '⇪' },
  { id: 'more', label: 'その他', ico: '≡' },
];
/** モードB・C：カット編集は構成から開く */
const TABS_BC: { id: Screen; label: string; ico: string }[] = [
  { id: 'plan', label: '企画', ico: '◎' },
  { id: 'assets', label: '素材', ico: '▣' },
  { id: 'compose', label: '構成', ico: '▤' },
  { id: 'output', label: '出力', ico: '⇪' },
  { id: 'more', label: 'その他', ico: '≡' },
];

const SAVE_JA = { saved: '保存済み', pending: '保存待ち', saving: '保存中…', error: '保存できません', conflict: '保存を停止中', memory: 'この環境では保存されません' };

export function App() {
  const screen = useStore((s) => s.screen);
  const project = useStore((s) => s.project);
  const save = useStore((s) => s.save);
  const saveError = useStore((s) => s.saveError);
  const toast = useStore((s) => s.toast);
  const hand = useStore((s) => s.settings.hand);
  const canUndo = useStore((s) => s.past.length > 0);
  const canRedo = useStore((s) => s.future.length > 0);
  const [askState, setAskState] = useState<{ msg: string; ok: string; resolve: (v: boolean) => void } | null>(null);

  useEffect(() => {
    setAskHook((msg, ok) => new Promise((resolve) => setAskState({ msg, ok, resolve })));
    return () => setAskHook(null);
  }, []);

  const body = !project && screen !== 'more' ? (
    <Start />
  ) : screen === 'plan' ? (
    <PlanScreen />
  ) : screen === 'assets' ? (
    <AssetsScreen />
  ) : screen === 'compose' ? (
    <ComposeScreen />
  ) : screen === 'cut' ? (
    <CutScreen />
  ) : screen === 'output' ? (
    <OutputScreen />
  ) : screen === 'more' ? (
    <MoreScreen />
  ) : (
    <Start />
  );

  return (
    <div className={hand === 'left' ? 'hand-left' : 'hand-right'}>
      {ENV === 'staging' && <div className="env-band">検証版（staging）— 本番とは保存データが別です</div>}
      {ENV === 'dev' && <div className="env-band" style={{ background: '#2f6b4b' }}>開発環境</div>}
      {project && (
        <header className="topbar">
          <button className="btn small ghost" onClick={() => setScreen('start')} aria-label="スタートへ戻る">
            ⌂
          </button>
          <div className="title" title={project.name}>
            {project.name}
          </div>
          <span className={'save-dot' + (save === 'error' || save === 'conflict' ? ' err' : '')} role="status">
            {SAVE_JA[save]}
          </span>
          <button className="btn small ghost" onClick={undo} disabled={!canUndo} aria-label="元に戻す">
            ↶
          </button>
          <button className="btn small ghost" onClick={redo} disabled={!canRedo} aria-label="やり直す">
            ↷
          </button>
        </header>
      )}
      {(save === 'error' || save === 'conflict') && (
        <div className="banner" role="alert">
          {saveError}
          {save === 'error' && (
            <>
              {' '}
              <button className="btn small" onClick={retrySave}>
                再試行
              </button>{' '}
              <button className="btn small" onClick={() => setScreen('more')}>
                ZIPに退避
              </button>
            </>
          )}
          {save === 'conflict' && (
            <>
              {' '}
              <button className="btn small" onClick={() => location.reload()}>
                再読み込み
              </button>
            </>
          )}
        </div>
      )}
      {save === 'memory' && (
        <div className="banner warn" role="status">
          この環境（プライベートブラウズ等）では端末に保存できません。閉じる前に「その他」からZIPで書き出してください。
        </div>
      )}
      <main className="wrap">{body}</main>
      {project && (
        <nav className="tabs" aria-label="画面の切り替え">
          {(project.mode === 'image' ? TABS_A : TABS_BC).map((t) => (
            <button key={t.id} className="tab" aria-current={screen === t.id || (t.id === 'compose' && screen === 'cut') ? 'page' : undefined} onClick={() => setScreen(t.id)}>
              <span className="ico" aria-hidden="true">
                {t.ico}
              </span>
              {t.label}
            </button>
          ))}
        </nav>
      )}
      {toast && (
        <div className="toast" role="status" key={toast.id}>
          {toast.msg}
        </div>
      )}
      {askState && (
        <Dialog
          title="確認"
          onClose={() => {
            askState.resolve(false);
            setAskState(null);
          }}
        >
          <p style={{ whiteSpace: 'pre-wrap' }}>{askState.msg}</p>
          <div className="row actions" style={{ justifyContent: 'flex-end' }}>
            <button
              className="btn"
              onClick={() => {
                askState.resolve(false);
                setAskState(null);
              }}
            >
              やめる
            </button>
            <button
              className="btn primary"
              onClick={() => {
                askState.resolve(true);
                setAskState(null);
              }}
            >
              {askState.ok}
            </button>
          </div>
        </Dialog>
      )}
    </div>
  );
}

/** モードA（手持ち画像）の3段階の案内 */
export function ModeASteps() {
  const project = useStore((s) => s.project);
  const screen = useStore((s) => s.screen);
  if (!project || project.mode !== 'image') return null;
  const c = project.cuts[0];
  const hasImage = !!c.startFrame?.assetId;
  const hasMotion = c.motions.m === 'set' && (c.motions.v?.length ?? 0) > 0;
  const steps: { s: Screen; label: string; done: boolean }[] = [
    { s: 'assets', label: '① 画像', done: hasImage },
    { s: 'cut', label: '② 動き', done: hasMotion },
    { s: 'output', label: '③ 出力', done: false },
  ];
  return (
    <div className="steps" aria-label="手順">
      {steps.map((x) => (
        <button key={x.s} className={x.done ? 'done' : ''} aria-current={screen === x.s ? 'step' : undefined} onClick={() => setScreen(x.s)}>
          {x.label}
        </button>
      ))}
    </div>
  );
}
