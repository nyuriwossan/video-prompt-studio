import { ResultImportButton } from './Results';
import { useEffect, useRef, useState } from 'react';
import { useStore, update, toast, saveSettings, openProject, removeProject, adoptSavedProject, flushSave, refreshList, closeProject, saveLog } from '../store';
import { getProject, putProject, cleanupAssets, ownUsage, getAsset } from '../storage/db';
import { exportProjectZip, estimateZipBytes, exportBackupZip, importBackupZip, importProjectZip, importProjectJSONText, zipFileName } from '../storage/archive';
import { exportProjectJSON } from '../model/migrate';
import { uid } from '../model/defaults';
import { APP_VERSION, ENV, BUILD } from '../env';
import { Fold, CopyBox, ask, fmtBytes, saveFile, canShareFiles } from './common';

const LICENSES = [
  ['React / React DOM', 'MIT'],
  ['fflate', 'MIT'],
  ['zod', 'MIT'],
];

export function MoreScreen() {
  const p = useStore((s) => s.project);
  const list = useStore((s) => s.list);
  const settings = useStore((s) => s.settings);
  const kb = useStore((s) => s.kb)!;
  const [usage, setUsage] = useState<{ own: number; quota?: number; used?: number; persisted?: boolean } | null>(null);
  const [busy, setBusy] = useState('');
  const [jsonText, setJsonText] = useState('');
  const [showJson, setShowJson] = useState(false);
  const zipIn = useRef<HTMLInputElement>(null);
  const backupIn = useRef<HTMLInputElement>(null);
  const share = canShareFiles();

  async function loadUsage() {
    const own = await ownUsage().catch(() => 0);
    const est = await navigator.storage?.estimate?.().catch(() => undefined);
    const persisted = await navigator.storage?.persisted?.().catch(() => undefined);
    setUsage({ own, quota: est?.quota, used: est?.usage, persisted });
  }
  useEffect(() => {
    loadUsage();
    refreshList();
  }, []);

  async function run(label: string, fn: () => Promise<void>) {
    setBusy(label);
    try {
      await fn();
    } catch (e: any) {
      toast(e?.message ?? `${label}に失敗しました`);
    }
    setBusy('');
  }

  const exportZip = (viaShare: boolean) =>
    run('書き出し', async () => {
      if (!p) return;
      await flushSave();
      const r = await exportProjectZip(p);
      if (r.missing.length) toast(`見つからない素材が ${r.missing.length} 件あり、含めずに書き出しました`);
      await saveFile(r.blob, zipFileName(p, 'project'), viaShare);
    });

  const importZip = (f?: File) =>
    f &&
    run('読み込み', async () => {
      await flushSave();
      const r = await importProjectZip(f, 'new');
      adoptSavedProject(r.project);
      toast(['読み込みました', ...r.warnings].join('。'));
    });

  const importJson = () =>
    run('読み込み', async () => {
      await flushSave();
      const r = await importProjectJSONText(jsonText);
      setJsonText('');
      adoptSavedProject(r.project);
      toast(['読み込みました（画像・音声は含まれません）', ...r.warnings].join('。'));
    });

  async function duplicate(id: string) {
    await flushSave();
    const src = await getProject(id);
    if (!src) return;
    const copy = { ...structuredClone(src), id: uid('p'), name: src.name + '（コピー）', revision: 0, updatedAt: new Date().toISOString() };
    await putProject(copy, -1);
    await refreshList();
    toast('複製しました');
  }

  const est = p ? estimateZipBytes(p) : null;

  return (
    <div>
      <h1>その他</h1>

      {p && (
        <section className="card stack">
          <h2>このプロジェクト</h2>
          <label className="field">
            <span className="lbl">名前</span>
            <input type="text" value={p.name} onChange={(e) => update((d) => void (d.name = e.target.value.slice(0, 100)), { coalesce: 'pname' })} />
          </label>
          <div className="row actions">
            <button className="btn primary" disabled={!!busy} onClick={() => exportZip(false)}>
              ZIPで書き出す（画像・音声を含む）
            </button>
            {share && (
              <button className="btn" disabled={!!busy} onClick={() => exportZip(true)}>
                共有シートで送る
              </button>
            )}
          </div>
          {est && <small>おおよそ {fmtBytes(est.total)}。別の端末に移すときや、バックアップに使えます。</small>}
          <Fold title="JSONだけを書き出す（画像・音声なし）">
            <button className="btn small" onClick={() => setShowJson((v) => !v)}>
              {showJson ? '閉じる' : 'JSONを表示'}
            </button>
            {showJson && <CopyBox label="project.json" text={exportProjectJSON(p)} />}
            <button className="btn small" onClick={() => saveFile(new Blob([exportProjectJSON(p)], { type: 'application/json' }), zipFileName(p, 'project').replace(/\.zip$/, '.json'))}>
              ファイルとして保存
            </button>
          </Fold>
          <Fold title="制作結果のJSONを読み込む">
            <p className="sub">制作担当（Muse など）から返ってきた結果の記録（制作指示書の末尾の形式）を、カットの記録に追加します。</p>
            <ResultImportButton />
          </Fold>
          <button className="btn" onClick={() => closeProject()}>
            スタート画面に戻る
          </button>
        </section>
      )}

      <section className="card stack">
        <h2>プロジェクト一覧</h2>
        {list.length === 0 && <p className="sub">まだ保存されたプロジェクトはありません。</p>}
        {list.map((m) => (
          <div key={m.id} className="row" style={{ borderBottom: '1px solid var(--line)', padding: '6px 0' }}>
            <div className="grow">
              <div>
                {m.name}
                {m.id === p?.id && <span className="badge">編集中</span>}
              </div>
              <small>{new Date(m.updatedAt).toLocaleString('ja-JP')}</small>
            </div>
            {m.id !== p?.id && (
              <button className="btn small" onClick={() => openProject(m.id)}>
                開く
              </button>
            )}
            <button className="btn small" onClick={() => duplicate(m.id)}>
              複製
            </button>
            <button
              className="btn small danger"
              onClick={async () => {
                if (await ask(`「${m.name}」を削除しますか？ 元に戻せません。必要ならZIPで書き出してから削除してください。`, '削除する')) {
                  await removeProject(m.id);
                  toast('削除しました');
                  loadUsage();
                }
              }}
            >
              削除
            </button>
          </div>
        ))}
        <div className="row actions">
          <button className="btn" disabled={!!busy} onClick={() => zipIn.current?.click()}>
            ZIPを読み込む
          </button>
        </div>
        <input ref={zipIn} type="file" accept=".zip,application/zip" hidden onChange={(e) => { importZip(e.target.files?.[0]); e.target.value = ''; }} />
        <Fold title="JSONを貼り付けて読み込む">
          <textarea aria-label="プロジェクトのJSON" value={jsonText} onChange={(e) => setJsonText(e.target.value)} placeholder='{"format":"video-prompt-studio/project", …}' />
          <button className="btn small" disabled={!jsonText.trim() || !!busy} onClick={importJson}>
            読み込む
          </button>
        </Fold>
      </section>

      <section className="card stack">
        <h2>保存とバックアップ</h2>
        <p className="sub">データはこの端末のブラウザ内にだけ保存され、外部には送信されません。ブラウザのデータ削除や、長期間使わないことで消える場合があるため、定期的に書き出してください。</p>
        {usage && (
          <table className="spec">
            <tbody>
              <tr>
                <th>この工房の素材</th>
                <td>{fmtBytes(usage.own)}</td>
              </tr>
              {usage.used !== undefined && (
                <tr>
                  <th>このサイト全体</th>
                  <td>
                    {fmtBytes(usage.used)}
                    {usage.quota ? `／上限の目安 ${fmtBytes(usage.quota)}` : ''}
                    <div className="sub">同じ github.io 上の他の工房の分を含む、ブラウザの推定値です。</div>
                  </td>
                </tr>
              )}
              <tr>
                <th>永続保存</th>
                <td>{usage.persisted === undefined ? '不明' : usage.persisted ? '許可済み' : '未許可'}</td>
              </tr>
            </tbody>
          </table>
        )}
        <div className="row actions">
          {usage && !usage.persisted && navigator.storage?.persist && (
            <button
              className="btn small"
              onClick={async () => {
                const ok = await navigator.storage.persist().catch(() => false);
                toast(ok ? '永続保存が許可されました' : 'ブラウザに許可されませんでした（ホーム画面に追加すると許可されやすくなります）');
                loadUsage();
              }}
            >
              永続保存を依頼する
            </button>
          )}
          <button
            className="btn small"
            onClick={() =>
              run('整理', async () => {
                await flushSave();
                const r = await cleanupAssets();
                toast(r.removed ? `使われていない素材 ${r.removed} 件（${fmtBytes(r.bytes)}）を削除しました` : '削除できる素材はありませんでした');
                loadUsage();
              })
            }
          >
            使われていない素材を整理
          </button>
        </div>
        <div className="row actions">
          <button
            className="btn"
            disabled={!!busy}
            onClick={() =>
              run('全体バックアップ', async () => {
                await flushSave();
                const r = await exportBackupZip();
                await saveFile(r.blob, `vps_backup_${new Date().toISOString().slice(0, 10).replace(/-/g, '')}.zip`, false);
                if (r.missing.length) toast(`見つからない素材 ${r.missing.length} 件を除いて書き出しました`);
              })
            }
          >
            全プロジェクトをバックアップ
          </button>
          <button className="btn" disabled={!!busy} onClick={() => backupIn.current?.click()}>
            バックアップから復元
          </button>
        </div>
        <input
          ref={backupIn}
          type="file"
          accept=".zip,application/zip"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f)
              run('復元', async () => {
                await flushSave();
                const r = await importBackupZip(f);
                await refreshList();
                toast(`${r.added}件のプロジェクトを追加しました（既存のプロジェクトは上書きしません）`);
                loadUsage();
              });
          }}
        />
        {busy && <p className="sub">{busy}中…</p>}
      </section>

      <SaveDiagnostics />

      <section className="card stack">
        <h2>表示の設定</h2>
        <div className="row">
          <span className="grow">表示モード</span>
          <div className="chips">
            <button className="chip" aria-pressed={settings.uiMode === 'beginner'} onClick={() => saveSettings({ uiMode: 'beginner' })}>
              かんたん
            </button>
            <button className="chip" aria-pressed={settings.uiMode === 'expert'} onClick={() => saveSettings({ uiMode: 'expert' })}>
              詳細
            </button>
          </div>
        </div>
        <div className="row">
          <span className="grow">利き手（主なボタンの寄せ）</span>
          <div className="chips">
            <button className="chip" aria-pressed={settings.hand === 'right'} onClick={() => saveSettings({ hand: 'right' })}>
              右手
            </button>
            <button className="chip" aria-pressed={settings.hand === 'left'} onClick={() => saveSettings({ hand: 'left' })}>
              左手
            </button>
          </div>
        </div>
      </section>

      <section className="card">
        <Fold title="使い方（画像から動画）">
          <ol style={{ paddingLeft: 18, margin: 0 }}>
            <li>素材：動かしたいイラストを1枚登録します。それが開始フレームになります。</li>
            <li>カット：「1カットの演出例」から選ぶか、主動作を1つと補助動作を選びます。迷ったら「静かな佇まい」から。</li>
            <li>出力：使うサービスを選び、プロンプト（Museは指示書）をコピーして、開始フレームと一緒に渡します。</li>
            <li>初めは短い尺・低コストの設定で1本だけ試し、結果を見てから広げてください。</li>
          </ol>
        </Fold>
        <Fold title="データと調査の情報">
          <p className="sub">
            辞書 {kb.meta?.dictionary ?? kb.dict.length} 項目・構成プリセット {kb.presets.length} 件・演出スタイル {kb.styles.length} 件（未検証）・サービス {kb.services.length} 件。調査日 {kb.meta?.researchDate ?? '—'}、Muse補足 {kb.meta?.museSupplementDate ?? '—'}。
            各サービスの仕様は変わります。「未確認」は確認できていない項目で、推測の値は入れていません。
          </p>
        </Fold>
        <Fold title="ライセンス">
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            {LICENSES.map(([n, l]) => (
              <li key={n} className="sub">
                {n}：{l}
              </li>
            ))}
          </ul>
        </Fold>
        <p className="sub" style={{ marginTop: 8 }}>
          動画プロンプト工房 v{APP_VERSION}（{ENV === 'prod' ? '本番' : ENV === 'staging' ? '検証版' : '開発'}・{BUILD}）
        </p>
      </section>
    </div>
  );
}

const SAVE_JA: Record<string, string> = { saved: '保存済み', pending: '保存待ち', saving: '保存中', error: '保存できていない', conflict: '別のタブと競合', memory: 'この端末に保存できない（メモリのみ）' };

/** 保存の状態と、素材が読み戻せるかの点検。不具合の調査用 */
function SaveDiagnostics() {
  const p = useStore((s) => s.project);
  const save = useStore((s) => s.save);
  const last = useStore((s) => s.lastSavedAt);
  const [check, setCheck] = useState<string>('');
  async function inspect() {
    if (!p) return;
    await flushSave();
    const lines: string[] = [];
    const stored = await getProject(p.id).catch((e) => {
      lines.push(`プロジェクトを読めない：${e?.name}`);
      return undefined;
    });
    lines.push(stored ? `保存済みのプロジェクト：あり（版 ${stored.revision}、${new Date(stored.updatedAt).toLocaleString('ja-JP')}）` : '保存済みのプロジェクト：なし');
    for (const a of p.assetRefs) {
      const s = await getAsset(a.id).catch((e) => ({ error: e } as any));
      if (!s) lines.push(`・${a.name}：素材が見つからない`);
      else if ((s as any).error) lines.push(`・${a.name}：読めない（${(s as any).error?.name}）`);
      else {
        const size = s.blob?.size ?? 0;
        lines.push(`・${a.name}：${size === a.bytes ? '読み戻せる' : `大きさが違う（${size}／${a.bytes}）`}`);
      }
    }
    setCheck(lines.join('\n'));
  }
  const log = saveLog();
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const report = [
    `動画プロンプト工房 v${APP_VERSION}（${ENV}・${BUILD}）`,
    ua,
    `保存の状態：${SAVE_JA[save] ?? save}`,
    `最後に保存できた時刻：${last ? new Date(last).toLocaleString('ja-JP') : 'この画面を開いてからはまだ'}`,
    check,
    '保存の記録：',
    ...(log.length ? log.map((l) => `${new Date(l.at).toLocaleString('ja-JP')} ${l.kind} ${l.msg}`) : ['（なし）']),
  ]
    .filter(Boolean)
    .join('\n');
  return (
    <section className="card">
      <Fold title="保存の診断（不具合の調査用）">
        <div className="stack">
          <p className="sub">保存がうまくいかないときに、ここの内容をコピーして知らせてください。画像そのものや作品の内容は含まれません（ファイル名は含まれます）。</p>
          {p && (
            <button className="btn small" onClick={inspect}>
              このプロジェクトの保存を点検する
            </button>
          )}
          <CopyBox label="診断の内容" text={report} />
        </div>
      </Fold>
    </section>
  );
}
