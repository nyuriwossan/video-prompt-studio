import { useRef, useState } from 'react';
import { useStore, update, toast, getState } from '../store';
import { suggestMaterials, imagePrompts, toMake, MATERIAL_JA, PRIORITY_JA, STATUS_JA as MAT_STATUS_JA } from '../engine/materials';
import { ensureAnalyzed } from './Music';
import { prepareImage, prepareAudio } from '../storage/assets';
import { putAsset } from '../storage/db';
import { createCharacter } from '../model/defaults';
import type { AssetRef, Character, MaterialType, Pronoun, Project } from '../model/types';
import { Fold, TextField, Thumb, Dialog, ask, fmtBytes, useAssetUrl, CopyBox } from './common';
import { RefSheetDialog } from './RefSheet';
import { CharacterVoiceFold } from './Voice';
import type { MaterialItem } from '../model/types';
import { ModeASteps } from './App';

export const TYPE_JA: Record<MaterialType, string> = {
  base: '基本立ち絵', three_view: '三面図・設定画（リファレンスシート）', front: '正面', side: '側面', back: '背面', full_body: '全身', upper_body: '上半身', face: '顔アップ',
  expression: '表情差分', pose: 'ポーズ差分', costume: '衣装・小物', background: '背景', group: '集合絵', storyboard: '絵コンテ（ラフ）',
  start_frame: '開始フレーム', end_frame: '終了フレーム', still_image: '静止画演出用', title_background: 'タイトル背景', other: 'その他',
};
const PRONOUNS: { v: Pronoun; label: string }[] = [
  { v: 'she', label: '彼女（she）' },
  { v: 'he', label: '彼（he）' },
  { v: 'neutral', label: '人物（the character）' },
  { v: 'name', label: '名前で呼ぶ' },
];

function removeAssetRefs(d: Project, id: string) {
  d.assetRefs = d.assetRefs.filter((a) => a.id !== id);
  for (const ch of d.characters) if (ch.refAssetIds) ch.refAssetIds = ch.refAssetIds.filter((x) => x !== id);
  for (const c of d.cuts) {
    if (c.startFrame?.assetId === id) delete c.startFrame.assetId;
    if (c.endFrame?.assetId === id) delete c.endFrame.assetId;
    c.refs = c.refs.filter((r) => r.assetId !== id);
  }
  if (d.audio?.assetId === id) delete d.audio;
}

export type ImageUse = 'start' | 'ref' | 'none';
export const USE_JA: Record<ImageUse, string> = { start: '開始フレーム（動画の1コマ目）', ref: '外見の参照資料', none: '使わない' };

/** 画像の使い方（カット1の開始フレーム／外見の参照資料／使わない）。外見の参照資料はキャラクターに紐付ける（v0.2.2） */
export function imageUseOf(p: Project, id: string): ImageUse {
  const c = p.cuts[0];
  if (c?.startFrame?.assetId === id) return 'start';
  if (c?.refs.some((r) => r.assetId === id)) return 'ref';
  if (p.characters.some((ch) => ch.refAssetIds?.includes(id))) return 'ref';
  return 'none';
}
export function setImageUse(d: Project, id: string, use: ImageUse) {
  const c = d.cuts[0];
  const a = d.assetRefs.find((x) => x.id === id);
  if (!a) return;
  for (const cut of d.cuts) cut.refs = cut.refs.filter((r) => r.assetId !== id);
  for (const ch of d.characters) if (ch.refAssetIds) ch.refAssetIds = ch.refAssetIds.filter((x) => x !== id);
  if (c && c.startFrame?.assetId === id) c.startFrame = undefined;
  if (use === 'start' && c) c.startFrame = { assetId: id };
  if (use === 'ref') {
    if (a.type === 'background' || a.type === 'costume') {
      if (c) c.refs.push({ assetId: id, role: a.type === 'background' ? 'background' : 'outfit', characterId: a.characterId });
    } else {
      const ch = d.characters.find((x) => x.id === a.characterId) ?? d.characters[0];
      if (ch) ch.refAssetIds = [...(ch.refAssetIds ?? []), id];
    }
  }
}
/** モードAで、キャラクター1人・カット1つのとき：2枚目以降は外見の参照資料として自動で紐付ける */
export function autoLinkEnabled(p: Project): boolean {
  return p.mode === 'image' && p.characters.length === 1 && p.cuts.length === 1;
}

export function AssetsScreen() {
  const p = useStore((s) => s.project)!;
  const kb = useStore((s) => s.kb)!;
  const expert = useStore((s) => s.settings.uiMode === 'expert');
  const imgRef = useRef<HTMLInputElement>(null);
  const audRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const images = p.assetRefs.filter((a) => a.kind === 'image');
  const audioRef = p.assetRefs.find((a) => a.kind === 'audio');
  const startId = p.cuts[0]?.startFrame?.assetId;
  const usedAsFrame = (id: string) => p.cuts.findIndex((c) => c.startFrame?.assetId === id || c.endFrame?.assetId === id);

  async function addImages(files: FileList | null) {
    if (!files?.length) return;
    setBusy(true);
    let added = 0;
    for (const f of Array.from(files)) {
      try {
        const prep = await prepareImage(f, f.name, p.mode === 'image' && !startId && added === 0 ? 'start_frame' : 'other');
        await putAsset({ id: prep.ref.id, blob: prep.blob, thumb: prep.thumb, mime: prep.ref.mime, bytes: prep.ref.bytes, savedAt: new Date().toISOString() });
        let linked = 'none' as ImageUse;
        update((d) => {
          if (!d.assetRefs.some((a) => a.id === prep.ref.id)) d.assetRefs.push({ ...prep.ref, characterId: d.characters[0]?.id });
          if (d.mode !== 'image') return;
          if (imageUseOf(d, prep.ref.id) !== 'none') return;
          if (!d.cuts[0].startFrame?.assetId) linked = 'start';
          else if (autoLinkEnabled(d)) linked = 'ref';
          if (linked !== 'none') setImageUse(d, prep.ref.id, linked);
        });
        if (linked === 'ref') toast(`${f.name} を「外見の参照資料」にしました。画像の下で使い方を変えられます`);
        added++;
      } catch (e: any) {
        toast(`${f.name}：${e?.message ?? '読み込めませんでした'}`);
      }
    }
    setBusy(false);
    if (added) toast(`${added}枚を登録しました`);
  }

  async function addAudio(f: File | undefined) {
    if (!f) return;
    setBusy(true);
    try {
      const prep = await prepareAudio(f, f.name);
      await putAsset({ id: prep.ref.id, blob: prep.blob, mime: prep.ref.mime, bytes: prep.ref.bytes, savedAt: new Date().toISOString() });
      update((d) => {
        const old = d.assetRefs.find((a) => a.kind === 'audio');
        if (old) removeAssetRefs(d, old.id);
        d.assetRefs.push(prep.ref);
        const dur = prep.ref.durationSec ?? 0;
        d.audio = {
          assetId: prep.ref.id, durationSec: dur, peaks: [], rms: [], useFrom: 0, useTo: dur, bgmAt: 0,
          fadeIn: { m: 'auto' }, fadeOut: { m: 'auto' }, beatOffset: 0, beatsPerBar: kb.defaults.beat.beatsPerBar,
          loudness: { m: 'auto' }, markers: [], syncPoints: [],
        };
      });
      toast('楽曲を登録しました');
      ensureAnalyzed(getState().project!).catch((e) => toast(`波形を解析できませんでした：${e?.message ?? ''}`));
    } catch (e: any) {
      toast(e?.message ?? '読み込めませんでした');
    }
    setBusy(false);
  }

  const editAsset = images.find((a) => a.id === editing);

  return (
    <div>
      <ModeASteps />
      <h1>素材</h1>

      <section className="card stack">
        <h2>画像</h2>
        <p className="sub">
          {p.mode === 'image'
            ? '動かしたい構図そのもののイラストを1枚選んでください。顔と手がはっきりしていて、出力したい比率に近い絵が向いています。'
            : 'キャラクターの立ち絵・背景・開始フレームなどを登録します。'}
        </p>
        <table className="spec" aria-label="素材の使い分け">
          <tbody>
            <tr>
              <th>開始フレーム</th>
              <td>動画の1コマ目として使う絵です。構図・ポーズ・背景が、動画の出発点になります。</td>
            </tr>
            <tr>
              <th>外見の参照資料</th>
              <td>三面図・設定画（リファレンスシート）など、キャラクターの顔・髪型・衣装を伝えるための資料です。1コマ目には使わず、指示書の「添付素材と役割」に参照資料として載せます。</td>
            </tr>
            <tr>
              <th>使い方の決め方</th>
              <td>1枚目は開始フレーム、2枚目以降は外見の参照資料になります（キャラクター1人・カット1つのとき）。画像の下の「使い方」で変えられます。</td>
            </tr>
          </tbody>
        </table>
        <div className="row actions">
          <button className="btn primary" disabled={busy} onClick={() => imgRef.current?.click()}>
            {busy ? '読み込み中…' : '画像を追加'}
          </button>
          <small>PNG・JPEG・WebP・GIF、1枚20MBまで</small>
        </div>
        <input ref={imgRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" multiple hidden onChange={(e) => { addImages(e.target.files); e.target.value = ''; }} />
        {images.length > 0 && (
          <div className="thumbs">
            {images.map((a) => (
              <div key={a.id} className={'thumb' + (a.id === startId ? ' sel' : '')}>
                <button className="pick" style={{ all: 'unset', display: 'block', width: '100%', cursor: 'pointer' }} onClick={() => setEditing(a.id)} aria-label={`${a.name}の設定を開く`}>
                  <Thumb id={a.id} alt={a.name} />
                </button>
                <div className="cap">
                  <div style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{a.name}</div>
                  {p.mode !== 'image' && usedAsFrame(a.id) >= 0 ? <span className="badge lock">カット{usedAsFrame(a.id) + 1}で使用中</span> : a.id === startId ? <span className="badge lock">開始フレームに使用中</span> : imageUseOf(p, a.id) === 'ref' ? <span className="badge obs">参照資料として添付</span> : <span className="badge">{TYPE_JA[a.type]}</span>}
                  <div className="sub">
                    {a.width}×{a.height}
                  </div>
                  {p.mode === 'image' && <UseSelect a={a} />}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="card stack">
        <h2>キャラクター</h2>
        {p.characters.map((ch, i) => (
          <CharacterEditor key={ch.id} ch={ch} index={i} expert={expert} />
        ))}
        <button className="btn" onClick={() => update((d) => void d.characters.push(createCharacter()))}>
          キャラクターを追加
        </button>
      </section>

      <section className="card stack">
        <h2>楽曲（任意）</h2>
        <p className="sub">{p.mode === 'image' ? 'BGMは登録と再生ができます。' : 'BGMを登録すると、「構成」で波形を見ながらマーカーを置き、カットを合わせられます。'}解析は端末内で行い、外部には送りません。</p>
        {audioRef ? <AudioItem a={audioRef} /> : null}
        <div className="row actions">
          <button className="btn" disabled={busy} onClick={() => audRef.current?.click()}>
            {audioRef ? '楽曲を差し替える' : '楽曲を追加'}
          </button>
          <small>MP3・M4A・WAV など、30MB・10分まで</small>
        </div>
        <input ref={audRef} type="file" accept="audio/*,.mp3,.m4a,.wav,.ogg,.flac" hidden onChange={(e) => { addAudio(e.target.files?.[0]); e.target.value = ''; }} />
      </section>

      {p.mode !== 'image' && <MaterialsSection />}

      {editAsset && <AssetDialog a={editAsset} onClose={() => setEditing(null)} />}
    </div>
  );
}

function UseSelect({ a }: { a: AssetRef }) {
  const p = useStore((s) => s.project)!;
  return (
    <label className="field" style={{ marginTop: 6 }}>
      <span className="lbl">使い方</span>
      <select
        aria-label={`${a.name}の使い方`}
        value={imageUseOf(p, a.id)}
        onChange={(e) => update((d) => setImageUse(d, a.id, e.target.value as ImageUse))}
      >
        {(Object.keys(USE_JA) as ImageUse[]).map((k) => (
          <option key={k} value={k}>
            {USE_JA[k]}
          </option>
        ))}
      </select>
    </label>
  );
}

function CharacterEditor({ ch, index, expert }: { ch: Character; index: number; expert: boolean }) {
  const kb = useStore((s) => s.kb)!;
  const [sheet, setSheet] = useState(false);
  const set = (fn: (c: Character) => void, coalesce?: string) =>
    update((d) => {
      const c = d.characters.find((x) => x.id === ch.id);
      if (c) fn(c);
    }, { coalesce: coalesce ? `${coalesce}:${ch.id}` : undefined });
  const listField = (key: 'allowedChanges' | 'regenConditions', label: string, defaults: string[]) => {
    const f = ch[key];
    const custom = f.m === 'set';
    return (
      <div className="stack">
        <div className="row">
          <span className="grow">{label}</span>
          <button className="chip" aria-pressed={!custom} onClick={() => set((c) => void (c[key] = custom ? { m: 'auto' } : { m: 'set', v: [...defaults] }))}>
            お任せ
          </button>
        </div>
        {custom ? (
          <textarea
            aria-label={label}
            value={(f.v ?? []).join('\n')}
            onChange={(e) => set((c) => void (c[key] = { m: 'set', v: e.target.value.split('\n').map((x) => x.slice(0, 200)).slice(0, 30) }), key)}
          />
        ) : (
          <small>お任せ：{defaults.join('、')}</small>
        )}
      </div>
    );
  };
  return (
    <div className="card soft stack">
      <div className="row">
        <h3 className="grow" style={{ margin: 0 }}>
          {ch.name || `キャラクター${index + 1}`}
        </h3>
        {index > 0 && (
          <button
            className="btn small danger"
            onClick={async () => {
              if (await ask(`「${ch.name || 'このキャラクター'}」を削除しますか？`, '削除'))
                update((d) => {
                  d.characters = d.characters.filter((x) => x.id !== ch.id);
                  for (const c of d.cuts) {
                    c.subjects = c.subjects.filter((s) => s !== ch.id);
                    if (c.speech?.speakerId === ch.id) delete c.speech.speakerId;
                  }
                });
            }}
          >
            削除
          </button>
        )}
      </div>
      <TextField label="名前" value={ch.name} onChange={(v) => set((c) => void (c.name = v.slice(0, 100)), 'cname')} />
      <label className="field">
        <span className="lbl">英語のプロンプトでの呼び方</span>
        <select value={ch.pronoun} onChange={(e) => set((c) => void (c.pronoun = e.target.value as Pronoun))}>
          {PRONOUNS.map((x) => (
            <option key={x.v} value={x.v}>
              {x.label}
            </option>
          ))}
        </select>
      </label>
      {ch.pronoun === 'name' && <TextField label="英語での名前" value={ch.nameEn ?? ''} placeholder="例：Teo" onChange={(v) => set((c) => void (c.nameEn = v.slice(0, 100)), 'nameEn')} />}
      <div>
        <div className="row" style={{ marginBottom: 6 }}>
          <span className="grow">変えてはいけない要素</span>
          <span className="badge lock">🔒 は文字数調整で削らない</span>
        </div>
        {ch.mustKeep.map((k, i) => (
          <div className="keep-row" key={i}>
            <input
              type="text"
              aria-label={`固定要素${i + 1}`}
              value={k.text}
              placeholder="例：silver long hair"
              onChange={(e) => set((c) => void (c.mustKeep[i].text = e.target.value.slice(0, 300)), `keep${i}`)}
            />
            <button className="btn small lockbtn" aria-pressed={k.locked} aria-label={k.locked ? '固定を外す' : '固定する'} onClick={() => set((c) => void (c.mustKeep[i].locked = !c.mustKeep[i].locked))}>
              {k.locked ? '🔒' : '🔓'}
            </button>
            <button className="btn small" aria-label="この要素を削除" onClick={() => set((c) => void c.mustKeep.splice(i, 1))}>
              ✕
            </button>
          </div>
        ))}
        <button className="btn small" onClick={() => set((c) => void c.mustKeep.push({ text: '', locked: true }))}>
          ＋ 要素を追加
        </button>
        <small style={{ display: 'block', marginTop: 4 }}>英語で書くと英語のプロンプトにそのまま入ります。日本語のままだと英語のプロンプトには翻訳されずに入ります（Muse宛ては日本語のままで問題ありません）。</small>
      </div>
      <Fold title="崩れの合否の基準（詳細）">
        <div className="stack">
          {listField('allowedChanges', '許容できる変化', kb.defaults.allowedChanges)}
          {listField('regenConditions', '再生成を検討する条件', kb.defaults.regenConditions)}
        </div>
      </Fold>
      <button className="btn small" onClick={() => setSheet(true)}>
        リファレンスシートのプロンプトを作る
      </button>
      {sheet && <RefSheetDialog characterId={ch.id} onClose={() => setSheet(false)} />}
      <CharacterVoiceFold ch={ch} />
      {expert && <TextField label="外見の英語記述（画像生成用・任意）" multiline value={ch.descEn ?? ''} onChange={(v) => set((c) => void (c.descEn = v.slice(0, 3000)), 'desc')} />}
    </div>
  );
}

function AudioItem({ a }: { a: AssetRef }) {
  const url = useAssetUrl(a.id, true);
  const p = useStore((s) => s.project)!;
  return (
    <div className="card soft stack">
      <div className="row">
        <b className="grow">{a.name}</b>
        <span className="sub">
          {a.durationSec?.toFixed(1)}秒・{fmtBytes(a.bytes)}
        </span>
      </div>
      {url && <audio controls preload="metadata" src={url} />}
      <RightsFields a={a} />
      <button
        className="btn small danger"
        onClick={async () => {
          if (await ask('楽曲をこのプロジェクトから外しますか？', '外す')) update((d) => removeAssetRefs(d, a.id));
        }}
      >
        外す
      </button>
      {!p.audio && <small>楽曲情報が見つかりません。登録し直してください。</small>}
    </div>
  );
}

function RightsFields({ a }: { a: AssetRef }) {
  const set = (k: 'source' | 'license' | 'memo', v: string) =>
    update((d) => {
      const x = d.assetRefs.find((y) => y.id === a.id);
      if (x) x.rights = { ...x.rights, [k]: v.slice(0, k === 'memo' ? 1000 : 300) };
    }, { coalesce: `rights:${a.id}:${k}` });
  return (
    <Fold title="出典・権利メモ（任意・SNS公開前の確認用）">
      <div className="stack">
        <TextField label="出典" value={a.rights?.source ?? ''} placeholder="例：自作／Sunoで生成" onChange={(v) => set('source', v)} />
        <TextField label="利用条件" value={a.rights?.license ?? ''} onChange={(v) => set('license', v)} />
        <TextField label="メモ" value={a.rights?.memo ?? ''} onChange={(v) => set('memo', v)} />
        <small>未入力でも制作や出力はできます。SNSに公開する前に確認してください。</small>
      </div>
    </Fold>
  );
}

function AssetDialog({ a, onClose }: { a: AssetRef; onClose: () => void }) {
  const p = useStore((s) => s.project)!;
  const url = useAssetUrl(a.id, true);
  const set = (fn: (x: AssetRef) => void, coalesce?: string) =>
    update((d) => {
      const x = d.assetRefs.find((y) => y.id === a.id);
      if (x) fn(x);
    }, { coalesce });
  const attr = (k: keyof AssetRef['attrs'], label: string) => (
    <TextField label={label} value={(a.attrs[k] as string) ?? ''} onChange={(v) => set((x) => void (x.attrs = { ...x.attrs, [k]: v.slice(0, 200) || undefined }), `attr:${a.id}:${k}`)} />
  );
  return (
    <Dialog title="画像の設定" onClose={onClose}>
      <div className="stack">
        {url && <img src={url} alt={a.name} style={{ width: '100%', maxHeight: '40vh', objectFit: 'contain', background: '#0c0b11', borderRadius: 10 }} />}
        <div className="sub">
          {a.name}・{a.width}×{a.height}・{fmtBytes(a.bytes)}
        </div>
        <label className="field">
          <span className="lbl">種類</span>
          <select
            value={a.type}
            onChange={(e) => {
              const t = e.target.value as MaterialType;
              set((x) => {
                x.type = t;
                if (t === 'three_view' || t === 'storyboard') x.usage = 'design_only';
              });
            }}
          >
            {Object.entries(TYPE_JA).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
          {a.type === 'three_view' && <small>三面図・設定画は、キャラクターの見た目を伝える資料として使う素材です。動画の1コマ目にしたい構図は、開始フレームとして別に登録してください。</small>}
        </label>
        <label className="field">
          <span className="lbl">キャラクター</span>
          <select value={a.characterId ?? ''} onChange={(e) => set((x) => void (x.characterId = e.target.value || undefined))}>
            <option value="">（なし・背景など）</option>
            {p.characters.map((c, i) => (
              <option key={c.id} value={c.id}>
                {c.name || `キャラクター${i + 1}`}
              </option>
            ))}
          </select>
        </label>
        {p.mode === 'image' && <UseSelect a={a} />}
        {p.mode !== 'image' && p.characters.length > 0 && a.type !== 'background' && a.type !== 'costume' && (
          <RefToggle a={a} />
        )}
        <Fold title="属性（衣装・場所・ポーズ・表情など）">
          <div className="stack">
            <small>同じキャラ・同じ種類でも、ここが違えば別の素材として扱います（必要素材の提案で使います）。</small>
            {attr('outfit', '衣装')}
            {attr('location', '場所・背景')}
            {attr('pose', 'ポーズ')}
            {attr('expression', '表情')}
            {attr('timeOfDay', '時間帯')}
          </div>
        </Fold>
        <RightsFields a={a} />
        <div className="row actions" style={{ justifyContent: 'space-between' }}>
          <button
            className="btn danger"
            onClick={async () => {
              if (await ask('この画像をプロジェクトから外しますか？（カットでの使用も外れます）', '外す')) {
                update((d) => removeAssetRefs(d, a.id));
                onClose();
              }
            }}
          >
            外す
          </button>
          <button className="btn primary" onClick={onClose}>
            閉じる
          </button>
        </div>
      </div>
    </Dialog>
  );
}

/** 外見の参照資料として、キャラクターに紐付ける（そのキャラクターが映るすべてのカットの指示書に載る） */
function RefToggle({ a }: { a: AssetRef }) {
  const p = useStore((s) => s.project)!;
  const ch = p.characters.find((x) => x.id === a.characterId) ?? p.characters[0];
  const on = !!ch.refAssetIds?.includes(a.id);
  return (
    <label className="row">
      <input
        type="checkbox"
        checked={on}
        onChange={(e) =>
          update((d) => {
            const c = d.characters.find((x) => x.id === ch.id);
            if (!c) return;
            c.refAssetIds = (c.refAssetIds ?? []).filter((x) => x !== a.id);
            if (e.target.checked) c.refAssetIds.push(a.id);
          })
        }
      />
      <span>
        「{ch.name || 'キャラクター'}」の外見の参照資料にする
        <br />
        <small>このキャラクターが映るカットの指示書に、参照資料として添付します。</small>
      </span>
    </label>
  );
}

const ITEM_STATUSES: MaterialItem['status'][] = ['suggested', 'have', 'make', 'skip'];

/** 必要素材の提案（モードB・C）。提案は規則による目安で、状態は利用者が決める */
function MaterialsSection() {
  const p = useStore((s) => s.project)!;
  const kb = useStore((s) => s.kb)!;
  const items = p.materialPlan;
  const images = p.assetRefs.filter((x) => x.kind === 'image');
  const prompts = new Map(imagePrompts(p, kb, toMake(items)).map((x) => [x.item.id, x]));
  const setItem = (id: string, fn: (m: MaterialItem) => void) =>
    update((d) => {
      const m = d.materialPlan.find((x) => x.id === id);
      if (m) {
        fn(m);
        m.manual = true;
      }
    });
  const cutNo = (id?: string) => (id ? p.cuts.findIndex((c) => c.id === id) + 1 : 0);
  const shared = items.filter((m) => m.scope === 'shared');
  const perCut = items.filter((m) => m.scope === 'cut');
  const count = (st: MaterialItem['status']) => items.filter((m) => m.status === st).length;
  const row = (m: MaterialItem) => {
    const pr = prompts.get(m.id);
    return (
      <div key={m.id} className="card soft stack" style={{ margin: 0 }}>
        <div className="row">
          <b className="grow">
            {m.scope === 'cut' ? `カット${cutNo(m.cutId)}：` : ''}
            {MATERIAL_JA[m.type]}
            {m.characterId ? `（${p.characters.find((c) => c.id === m.characterId)?.name || 'キャラクター'}）` : ''}
          </b>
          <span className={'badge' + (m.priority === 'required' ? ' lock' : '')}>{PRIORITY_JA[m.priority]}</span>
        </div>
        <small>{m.reasonJa}</small>
        {m.compositionJa && <small>構図：{m.compositionJa}</small>}
        {m.scope === 'shared' && m.cutIds.length > 0 && <small>使うカット：{m.cutIds.map((id) => cutNo(id)).filter(Boolean).join('・')}</small>}
        <div className="row">
          <label className="field mini">
            <span className="lbl">状態</span>
            <select aria-label={`${MATERIAL_JA[m.type]}の状態`} value={m.status} onChange={(e) => setItem(m.id, (x) => void (x.status = e.target.value as MaterialItem['status']))}>
              {ITEM_STATUSES.map((k) => (
                <option key={k} value={k}>
                  {MAT_STATUS_JA[k]}
                </option>
              ))}
            </select>
          </label>
          {m.status === 'have' && images.length > 0 && (
            <label className="field mini">
              <span className="lbl">手持ちの画像</span>
              <select value={m.assetId ?? ''} onChange={(e) => setItem(m.id, (x) => void (x.assetId = e.target.value || undefined))}>
                <option value="">（選ばない）</option>
                {images.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {m.manual && <span className="badge auto">手で変更</span>}
        </div>
        {pr && (
          <Fold title="画像生成プロンプト">
            <div className="stack">
              <CopyBox label="日本語（自然文）" text={pr.ja} />
              <CopyBox label="英語（自然文）" text={pr.en} />
              <CopyBox label="タグ列" text={pr.tags} />
              {pr.omitted.length > 0 && <small>日本語のため英語のプロンプトに入れていない内容：{pr.omitted.join('、')}</small>}
              <small>画像生成AIの結果は保証されません。文字は画像に入れず、編集でテロップとして載せます。</small>
            </div>
          </Fold>
        )}
      </div>
    );
  };
  return (
    <section className="card stack">
      <h2>必要素材</h2>
      <p className="sub">カット構成から、用意すると良い素材を工房の規則で提案します（目安で、生成結果を保証するものではありません）。手持ちの画像で足りるものは「手持ちで足りる」、作るものは「作る」にしてください。手で変えた状態は、提案を更新しても残ります。</p>
      <div className="row actions">
        <button
          className="btn primary"
          onClick={() => {
            update((d) => void (d.materialPlan = suggestMaterials(d, kb)));
            toast('必要素材の提案を更新しました');
          }}
        >
          {items.length ? '提案を更新' : '必要素材を提案する'}
        </button>
        {items.length > 0 && (
          <small>
            {ITEM_STATUSES.map((k) => `${MAT_STATUS_JA[k]} ${count(k)}`).join('・')}
          </small>
        )}
      </div>
      {shared.length > 0 && <h3 style={{ margin: '4px 0 0' }}>共通の素材</h3>}
      {shared.map(row)}
      {perCut.length > 0 && <h3 style={{ margin: '8px 0 0' }}>カットごとの素材</h3>}
      {perCut.map(row)}
    </section>
  );
}
