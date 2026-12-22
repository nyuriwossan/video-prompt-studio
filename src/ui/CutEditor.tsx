import { useMemo } from 'react';
import { useStore, update, setScreen, toast, openCut } from '../store';
import { computeTimeline, durationSpecFor, type Issue } from '../model/timeline';
import { checkProject, ackKey, motionBudgetFor } from '../engine/checks';
import { AVOID_PRESETS, fitsPeople, labelJa } from '../engine/elements';
import { isManual, LOOK_JA, LOOK_KEYS } from '../engine/style';
import { STATUS_JA, type DictItem } from '../data/kb';
import type { Cut, Field } from '../model/types';
import { Chips, AutoSelect, AutoNumber, Fold, TextField, Thumb } from './common';
import { ModeASteps } from './App';
import { SpeechSection } from './Speech';

const SHOTS = [
  { v: 'wide', label: '引き（全景）' },
  { v: 'full', label: '全身' },
  { v: 'upper', label: '上半身' },
  { v: 'closeup', label: '顔アップ' },
  { v: 'detail', label: '細部の寄り' },
];

export function IssueList({ issues, cutId }: { issues: Issue[]; cutId?: string }) {
  const list = issues.filter((i) => (cutId ? i.cutId === cutId || !i.cutId : true));
  if (!list.length) return null;
  return (
    <div aria-label="警告とエラー">
      {list.map((i, k) => (
        <div key={k} className={'issue ' + i.level} role={i.level === 'error' ? 'alert' : undefined}>
          <b>{i.level === 'error' ? 'エラー' : i.level === 'warning' ? '注意' : '参考'}</b>：{i.msg}
          {i.options?.length ? (
            <ul>
              {i.options.map((o) => (
                <li key={o}>{o}</li>
              ))}
            </ul>
          ) : null}
          {i.level !== 'error' && (
            <div style={{ marginTop: 4 }}>
              <button className="btn small" onClick={() => update((d) => void (d.acks.includes(ackKey(i)) || d.acks.push(ackKey(i))))}>
                意図的に採用する（一覧から外す）
              </button>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function DictChips({ items, value, onChange, multi, max, label, more }: { items: DictItem[]; value: string[]; onChange: (v: string[]) => void; multi?: boolean; max?: number; label: string; more?: { title: string; categories: string[] } }) {
  const cats = Array.from(new Set(items.map((i) => i.category)));
  const group = (c: string) => (
    <div key={c}>
      <div className="sub" style={{ marginBottom: 4 }}>
        {c}
      </div>
      <Chips
        label={`${label}：${c}`}
        multi={multi}
        max={max}
        value={value}
        onChange={onChange}
        options={items
          .filter((i) => i.category === c)
          .map((i) => ({
            id: i.id,
            title: i.tipJa,
            label: (
              <>
                {i.nameJa}
                {i.status === 'observed' && <span className="badge obs">観察あり</span>}
              </>
            ),
          }))}
      />
    </div>
  );
  const basic = cats.filter((c) => !more?.categories.includes(c));
  const extra = cats.filter((c) => more?.categories.includes(c));
  const extraChosen = items.filter((i) => extra.includes(i.category) && value.includes(i.id)).length;
  return (
    <div className="stack">
      {basic.map(group)}
      {more && extra.length > 0 && (
        <Fold title={more.title} open={extraChosen > 0} badge={extraChosen ? <span className="badge">{extraChosen}件選択中</span> : undefined}>
          <div className="stack">{extra.map(group)}</div>
        </Fold>
      )}
    </div>
  );
}

function Notes({ items }: { items: DictItem[] }) {
  if (!items.length) return null;
  return (
    <div className="stack" style={{ marginTop: 8 }}>
      {items.map((i) => (
        <div key={i.id} className="card soft" style={{ margin: 0, padding: 10 }}>
          <div className="row">
            <b className="grow">{i.nameJa}</b>
            <span className={'badge' + (i.status === 'observed' ? ' obs' : '')}>{STATUS_JA[i.status]}</span>
          </div>
          <small style={{ display: 'block' }}>コツ：{i.tipJa}</small>
          <small style={{ display: 'block' }}>失敗しやすい例：{i.failureJa}</small>
          <small style={{ display: 'block' }}>根拠：{i.evidenceJa}</small>
        </div>
      ))}
    </div>
  );
}

/** 2人以上のカットで、その動作をだれがするかを決める */
function ActorSelects({ items, cut, setCut }: { items: DictItem[]; cut: Cut; setCut: (fn: (c: Cut) => void) => void }) {
  const p = useStore((s) => s.project)!;
  if (!items.length) return null;
  const chars = p.characters.filter((c) => cut.subjects.includes(c.id));
  return (
    <div className="card soft stack" style={{ margin: 0 }}>
      <b>だれの動作か</b>
      {items.map((d) => (
        <label key={d.id} className="field">
          <span className="lbl">{d.nameJa}</span>
          <select
            aria-label={`「${d.nameJa}」をする人物`}
            value={chars.some((c) => c.id === cut.actors?.[d.id]) ? cut.actors![d.id] : 'all'}
            onChange={(e) =>
              setCut((c) => {
                const a = { ...(c.actors ?? {}) };
                if (e.target.value === 'all') delete a[d.id];
                else a[d.id] = e.target.value;
                c.actors = Object.keys(a).length ? a : undefined;
              })
            }
          >
            <option value="all">全員</option>
            {chars.map((c) => (
              <option key={c.id} value={c.id}>
                {labelJa(p, c)}
              </option>
            ))}
          </select>
        </label>
      ))}
    </div>
  );
}

function FramePicker({ label, value, onPick }: { label: string; value?: string; onPick: (id?: string) => void }) {
  const p = useStore((s) => s.project)!;
  const images = p.assetRefs.filter((a) => a.kind === 'image');
  if (!images.length)
    return (
      <div className="stack">
        <span className="sub">{label}：画像がまだありません。</span>
        <button className="btn" onClick={() => setScreen('assets')}>
          素材で画像を追加する
        </button>
      </div>
    );
  return (
    <div>
      <div className="sub" style={{ marginBottom: 4 }}>
        {label}
      </div>
      <div className="thumbs">
        {images.map((a) => (
          <button key={a.id} className={'thumb pick' + (a.id === value ? ' sel' : '')} style={{ padding: 0, color: 'inherit' }} onClick={() => onPick(a.id === value ? undefined : a.id)} aria-pressed={a.id === value} aria-label={`${a.name}を${label}にする`}>
            <Thumb id={a.id} alt={a.name} />
            <div className="cap">{a.name}</div>
          </button>
        ))}
      </div>
    </div>
  );
}

export function CutScreen() {
  const p = useStore((s) => s.project)!;
  const kb = useStore((s) => s.kb)!;
  const expert = useStore((s) => s.settings.uiMode === 'expert');
  const index = Math.max(0, Math.min(p.cuts.length - 1, useStore((s) => s.cutIndex)));
  const multi = p.mode !== 'image';
  const cut = p.cuts[index];
  const tl = useMemo(() => computeTimeline(p, kb), [p, kb]);
  const issues = useMemo(() => checkProject(p, kb), [p, kb]);
  const rc = tl.cuts[index];
  const setCut = (fn: (c: Cut) => void, coalesce?: string) =>
    update((d) => {
      const c = d.cuts.find((x) => x.id === cut.id);
      if (c) fn(c);
    }, { coalesce: coalesce ? `${coalesce}:${cut.id}` : undefined });
  const arr = (f: Field<string[]>) => (f.m === 'set' ? f.v ?? [] : []);
  // 辞書61項目に、演出スタイル用に足した語彙を加える。人数に合わない項目は、選択中のものだけ出す
  const people = cut.subjects.length;
  const all = [...kb.dict, ...kb.phrases].filter((d) => fitsPeople(d, people) || (cut.motions.m === 'set' && cut.motions.v?.includes(d.id)) || cut.camera.v === d.id || (cut.directions.m === 'set' && cut.directions.v?.includes(d.id)));
  const motions = all.filter((d) => d.kind === 'motion');
  const mainItems = motions.filter((d) => d.role === 'main');
  const auxItems = motions.filter((d) => d.role === 'aux');
  const timingItems = motions.filter((d) => d.role === 'timing');
  const roleOf = (id: string) => kb.byId.get(id)?.role;
  const mainIds = arr(cut.motions).filter((id) => roleOf(id) === 'main');
  const auxIds = arr(cut.motions).filter((id) => roleOf(id) === 'aux');
  const timingIds = arr(cut.motions).filter((id) => roleOf(id) === 'timing');
  const setMotions = (m: string[], a: string[], t: string[]) => {
    const v = [...m, ...a, ...t];
    setCut((c) => void (c.motions = v.length ? { m: 'set', v } : { m: 'unset' }));
  };
  const budgetSec = rc.method === 'video' && rc.G !== null ? rc.G : cut.durationSec;
  const budget = motionBudgetFor(kb, budgetSec);
  const same = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));
  const activePreset = kb.directionPresets.find(
    (x) =>
      same(x.motions, arr(cut.motions)) &&
      (cut.camera.m === 'set' ? cut.camera.v : undefined) === x.camera &&
      same(x.directions, arr(cut.directions)),
  )?.id;
  /** 演出プリセットを1回の操作として適用する（Undo 1回で適用前に戻る） */
  const applyPreset = (id: string) => {
    const x = kb.directionPresets.find((d) => d.id === id);
    if (!x) return;
    const had = arr(cut.motions).length > 0 || cut.camera.m === 'set' || arr(cut.directions).length > 0;
    setCut((c) => {
      c.motions = x.motions.length ? { m: 'set', v: [...x.motions] } : { m: 'unset' };
      c.camera = x.camera ? { m: 'set', v: x.camera } : { m: 'unset' };
      c.directions = x.directions.length ? { m: 'set', v: [...x.directions] } : { m: 'unset' };
      if (x.speed) c.speed = { m: 'set', v: x.speed } as any;
    });
    toast(had ? `「${x.nameJa}」を適用しました。前の設定は「元に戻す（↶）」で戻せます` : `「${x.nameJa}」を適用しました`);
  };
  const cameras = all.filter((d) => d.kind === 'camera');
  const directions = all.filter((d) => d.kind === 'direction');
  const chosen = (ids: string[]) => ids.map((id) => kb.byId.get(id)).filter(Boolean) as DictItem[];
  const freeAvoid = cut.avoid.filter((a) => !AVOID_PRESETS.some((x) => x.id === a));
  const style = p.plan.style ? kb.styleById.get(p.plan.style.id) : undefined;
  const byHand = style ? LOOK_KEYS.filter((k) => isManual(cut, k, kb)) : [];
  const fromStyle = style ? LOOK_KEYS.filter((k) => cut.look?.applied && k in cut.look.applied && !byHand.includes(k)) : [];
  const { modelJa } = durationSpecFor(p, kb);
  const target = kb.serviceById.get(p.output.target);

  return (
    <div>
      <ModeASteps />
      {multi && (
        <div className="row" style={{ marginBottom: 6 }}>
          <button className="btn small" onClick={() => setScreen('compose')}>
            ← 構成
          </button>
          <span className="grow" />
          <button className="btn small" aria-label="前のカット" disabled={index === 0} onClick={() => openCut(index - 1)}>
            ◀ 前
          </button>
          <b>
            {index + 1}/{p.cuts.length}
          </b>
          <button className="btn small" aria-label="次のカット" disabled={index >= p.cuts.length - 1} onClick={() => openCut(index + 1)}>
            次 ▶
          </button>
        </div>
      )}
      <h1>
        カット{p.cuts.length > 1 ? ` ${index + 1}` : ''}の演出
        {multi && <span className="sub" style={{ fontSize: '0.9rem', fontWeight: 400 }}> {rc.start}〜{rc.end}秒・{rc.method === 'video' ? '動画生成' : rc.method === 'still' ? '静止画演出' : 'タイトルカード'}</span>}
      </h1>
      <IssueList issues={issues} cutId={cut.id} />
      {style && (
        <p className="sub">
          演出スタイル「{style.nameJa}」（未検証の設計提案）：{fromStyle.length ? `${fromStyle.map((k) => LOOK_JA[k]).join('・')}に反映中。` : 'このカットへの反映なし。'}
          {byHand.length > 0 && `手で変えた${byHand.map((k) => LOOK_JA[k]).join('・')}は、重ね直しや切り替えでも残ります。`}
        </p>
      )}

      {multi && (
        <section className="card stack">
          <label className="field">
            <span className="lbl">見出し</span>
            <input type="text" value={cut.label ?? ''} placeholder="例：振り返る" onChange={(e) => setCut((c) => void (c.label = e.target.value.slice(0, 200)), 'label')} />
          </label>
          {rc.method === 'still' && (
            <AutoSelect
              label="静止画の動かし方（編集で付ける）"
              field={cut.stillMotion as any}
              options={[{ v: 'none', label: '動かさない' }, { v: 'zoom_in', label: 'ゆっくり寄る' }, { v: 'zoom_out', label: 'ゆっくり引く' }, { v: 'pan_left', label: '左へ流す' }, { v: 'pan_right', label: '右へ流す' }]}
              autoLabel="ゆっくり寄る"
              onChange={(f) => setCut((c) => void (c.stillMotion = f as any))}
            />
          )}
          {rc.method === 'title' && <p className="sub">タイトルカードは生成しません。背景を「開始フレーム」で選び、文字は「構成」のテロップで編集時に載せます。凝った文字は作品紹介画像工房で作れます。</p>}
        </section>
      )}

      <section className="card stack">
        <h2>{rc.method === 'video' ? '開始フレーム' : rc.method === 'still' ? '使う画像' : 'タイトルの背景'}</h2>
        <FramePicker label={rc.method === 'video' ? 'このカットの1コマ目' : rc.method === 'still' ? 'このカットに映す画像' : '背景の画像'} value={cut.startFrame?.assetId} onPick={(id) => setCut((c) => { c.startFrame = id ? { assetId: id } : undefined; if (id) c.refs = c.refs.filter((r) => r.assetId !== id); })} />
        {rc.method === 'video' && <Fold title="終了フレーム（任意）" badge={cut.endFrame?.assetId ? <span className="badge lock">指定あり</span> : undefined}>
          <p className="sub">表情の変化や振り返りの到達点を固定したいときに使います。開始フレームと画角・背景・光を揃え、変える要素は1つに絞るのが目安です。</p>
          <FramePicker label="最後の状態" value={cut.endFrame?.assetId} onPick={(id) => setCut((c) => { c.endFrame = id ? { assetId: id } : undefined; if (id) c.refs = c.refs.filter((r) => r.assetId !== id); })} />
        </Fold>}
      </section>

      {p.characters.length > 0 && (
        <section className="card stack">
          <h2>映る人物</h2>
          <Chips
            label="映る人物"
            multi
            value={cut.subjects}
            options={p.characters.map((ch) => ({ id: ch.id, label: labelJa(p, ch) }))}
            onChange={(v) => setCut((c) => void (c.subjects = v))}
          />
          <small>
            {cut.subjects.length === 0
              ? '人物のいないカットです。人物の動作・顔・衣装についての文は出力に入れません。'
              : cut.subjects.length === 1
                ? 'このカットに映るのは1人です。風景や物だけのカットにするときは、選択を外してください。'
                : `このカットに映るのは${cut.subjects.length}人です。全員分の「変えない特徴」を出力に入れます。`}
          </small>
        </section>
      )}

      {rc.method === 'video' && (
        <>
      <section className="card stack">
        <h2>1カットの演出例（任意）</h2>
        <p className="sub">動き・カメラ・演出をまとめて設定します。設定したあとで個別に変えられます。組み合わせは工房の提案で、生成結果は未検証です。</p>
        <Chips
          label="1カットの演出例"
          value={activePreset ? [activePreset] : []}
          options={kb.directionPresets.map((x) => ({ id: x.id, label: x.nameJa, title: x.descJa }))}
          onChange={(v) => v[0] && applyPreset(v[0])}
        />
        {activePreset && <small>{kb.directionPresets.find((x) => x.id === activePreset)?.descJa}</small>}
      </section>

      <section className="card stack">
        <h2>動き</h2>
        <p className="sub">
          生成尺{budgetSec}秒の目安：主動作{budget.main}つ・補助動作{budget.aux}つまで（工房独自の設計上の目安で、生成AIの確定的な制約ではありません）。「観察あり」は実験で1回それらしく動いたもので、効果を保証するものではありません。
        </p>
        <h3 style={{ margin: '4px 0 0' }}>主動作{expert ? '（複数選ぶと、選んだ順に出力）' : '（1つ）'}</h3>
        <small>このカットで見せたい動作です。選ばずに補助動作だけでも作れます。{people === 0 ? '人物のいないカットなので、場所と物の動きだけを出しています。' : people === 1 ? '二人・集団の動作は、「映る人物」で2人以上を選ぶと出ます。' : ''}</small>
        <DictChips
          items={mainItems}
          label="主動作"
          multi={expert}
          more={people ? { title: '大きな動き・複数人物・追加の動作', categories: ['複数人物', 'アクション', ...new Set(kb.phrases.filter((d) => d.role === 'main').map((d) => d.category))] } : undefined}
          value={mainIds}
          onChange={(v) => setMotions(v, auxIds, timingIds)}
        />
        <h3 style={{ margin: '8px 0 0' }}>補助動作（複数可）</h3>
        <small>主動作に添える小さな動きです。</small>
        <DictChips items={auxItems} label="補助動作" multi value={auxIds} onChange={(v) => setMotions(mainIds, v, timingIds)} />
        {(expert || timingIds.length > 0) && (
          <Fold title="時間の指定（詳細）" open={timingIds.length > 0} badge={timingIds.length ? <span className="badge">{timingIds.length}件</span> : undefined}>
            <p className="sub">動作ではなく、時間の使い方の指定です（秒数・順番・ループ・静止など）。</p>
            <DictChips items={timingItems} label="時間の指定" multi value={timingIds} onChange={(v) => setMotions(mainIds, auxIds, v)} />
          </Fold>
        )}
        {cut.subjects.length > 1 && <ActorSelects items={chosen(arr(cut.motions)).filter((d) => d.minPeople === 1)} cut={cut} setCut={setCut} />}
        <Notes items={chosen(arr(cut.motions))} />
      </section>

      <section className="card stack">
        <h2>カメラ</h2>
        <DictChips items={cameras} label="カメラ" more={{ title: 'その他のカメラワーク', categories: ['トラッキング', 'オービット', 'クレーン', 'フォーカス', '視点', '質感', 'アングル', '場面を限定しない（追加）'] }} value={cut.camera.m === 'set' && cut.camera.v ? [cut.camera.v] : []} onChange={(v) => setCut((c) => void (c.camera = v[0] ? { m: 'set', v: v[0] } : { m: 'unset' }))} />
        <Notes items={chosen(cut.camera.m === 'set' && cut.camera.v ? [cut.camera.v] : [])} />
      </section>

      <section className="card stack">
        <h2>演出（任意）</h2>
        <Fold title="光・天候・粒子・色調など" badge={arr(cut.directions).length ? <span className="badge">{arr(cut.directions).length}件</span> : undefined}>
          <DictChips items={directions} label="演出" multi max={4} value={arr(cut.directions)} onChange={(v) => setCut((c) => void (c.directions = v.length ? { m: 'set', v } : { m: 'unset' }))} />
          <Notes items={chosen(arr(cut.directions))} />
        </Fold>
      </section>

        </>
      )}

      <SpeechSection p={p} cut={cut} tl={tl} index={index} />

      <section className="card stack">
        <h2>尺と見え方</h2>
        <label className="field">
          <span className="lbl">完成映像上の尺（秒）</span>
          <input type="number" min={0.5} max={600} step={0.5} value={cut.durationSec} onChange={(e) => {
            const v = Number(e.target.value);
            if (Number.isFinite(v) && v >= 0.5) setCut((c) => void (c.durationSec = Math.min(600, Math.round(v * 2) / 2)), 'dur');
          }} />
          <small>
            生成尺は{rc.method === 'video' && rc.G !== null ? `${rc.G}秒` : '—'}
            {rc.auto.genSec && rc.method === 'video' ? '（お任せ）' : ''}
            {modelJa ? `・${modelJa}` : ''}。生成尺が長い場合は、編集で採用区間を切り出します。
          </small>
        </label>
        <div className="grid2">
          <AutoSelect label="画角" field={cut.shotSize as any} options={SHOTS} autoLabel="開始フレームのまま" onChange={(f) => setCut((c) => void (c.shotSize = f as any))} />
          <AutoSelect label="動きの速さ" field={cut.speed as any} options={[{ v: 'slow', label: 'ゆっくり' }, { v: 'normal', label: 'ふつう' }, { v: 'fast', label: '速い' }]} autoLabel="ふつう" onChange={(f) => setCut((c) => void (c.speed = f as any))} />
        </div>
      </section>

      {rc.method === 'video' && (
      <section className="card stack">
        <h2>避けたいこと（任意）</h2>
        <p className="sub">{target?.negativeField?.value === true ? 'ネガティブ欄に入れます。' : 'ネガティブ欄が確認できていないサービスでは、肯定文に言い換えて本文に入れます。'}</p>
        <Chips
          label="避けたいこと"
          multi
          value={cut.avoid.filter((a) => AVOID_PRESETS.some((x) => x.id === a))}
          options={AVOID_PRESETS.map((x) => ({ id: x.id, label: x.ja }))}
          onChange={(v) => setCut((c) => void (c.avoid = [...v, ...freeAvoid]))}
        />
        <TextField
          label="その他（1行に1つ。言い換えられないものは生成後の確認項目になります）"
          multiline
          value={freeAvoid.join('\n')}
          onChange={(t) => setCut((c) => void (c.avoid = [...c.avoid.filter((a) => AVOID_PRESETS.some((x) => x.id === a)), ...t.split('\n').map((x) => x.slice(0, 200)).filter((x, i, a) => x || i < a.length - 1).slice(0, 30)]), 'avoid')}
        />
      </section>
      )}

      <section className="card stack">
        <h2>自由入力（任意）</h2>
        <TextField label="日本語" multiline value={cut.freeJa ?? ''} onChange={(v) => setCut((c) => void (c.freeJa = v.slice(0, 5000)), 'freeJa')} hint="Muse・日本語出力では主な指示として使います。英語のプロンプトには翻訳されずに入ります。" />
        <TextField label="英語" multiline value={cut.freeEn ?? ''} onChange={(v) => setCut((c) => void (c.freeEn = v.slice(0, 5000)), 'freeEn')} />
      </section>

      <section className="card">
        <Fold title="制作の条件" badge={<span className="badge auto">{Object.values(rc.auto).every(Boolean) ? 'すべてお任せ' : '一部指定'}</span>}>
          <div className="stack">
            <AutoSelect label="制作方式" field={cut.method as any} options={[{ v: 'video', label: '動画生成' }, { v: 'still', label: '静止画演出（生成しない）' }, { v: 'title', label: 'タイトルカード' }]} autoLabel={rc.method === 'video' ? '動画生成' : rc.method === 'still' ? '静止画演出' : 'タイトルカード'} onChange={(f) => setCut((c) => void (c.method = f as any))} />
            {rc.method === 'video' && (
              <>
                <AutoNumber label="生成尺" field={cut.genSec} autoValue={rc.G} unit="秒" min={0.5} max={600} step={0.5} onChange={(f) => setCut((c) => void (c.genSec = f))} />
                <AutoNumber label="採用開始（生成クリップの何秒目から使うか）" field={cut.useIn} autoValue={rc.useIn} unit="秒" min={0} max={600} step={0.1} onChange={(f) => setCut((c) => void (c.useIn = f))} />
                <AutoSelect label="生成された音声" field={cut.genAudio as any} options={[{ v: 'remove', label: '除去する（無音）' }, { v: 'use', label: 'そのまま使う' }, { v: 'replace', label: '除去して別の音源に差し替える' }]} autoLabel={rc.auto.genAudio && rc.genAudio === 'use' ? 'そのまま使う（セリフを一緒に生成するため）' : '除去する'} hint="動画に付いてくる音声の扱いです。後編集で重ねるナレーションとは別の設定です。" onChange={(f) => setCut((c) => void (c.genAudio = f as any))} />
                <AutoNumber label="最大試行回数" field={cut.maxAttempts} autoValue={rc.maxAttempts} unit="回" min={1} max={20} step={1} onChange={(f) => setCut((c) => void (c.maxAttempts = f))} />
                <small>最大試行回数は試行の上限です。自動で再生成してよいという許可ではありません。有料生成やクレジットの消費は、別に承認が必要です。</small>
                <AutoSelect label="上限に達したとき" field={cut.fallback as any} options={[{ v: 'still', label: '静止画演出に差し替える' }, { v: 'drop', label: 'このカットを使わない' }, { v: 'none', label: '差し替えない' }]} autoLabel="静止画演出に差し替える" onChange={(f) => setCut((c) => void (c.fallback = f as any))} />
              </>
            )}
            <AutoSelect label="優先度" field={cut.priority as any} options={[{ v: 'required', label: '必須' }, { v: 'optional', label: '落としてよい' }]} autoLabel={rc.priority === 'required' ? '必須' : '落としてよい'} onChange={(f) => setCut((c) => void (c.priority = f as any))} />
          </div>
        </Fold>
        {expert && (
          <Fold title="時間の区切り（区間指定・詳細）">
            <p className="sub">「0-2秒は…」のように区切って指示します。厳密な一致はせず、概ね追従する程度とされます（Muse実験1回・PIXAI公式の書式例）。</p>
            {(cut.beats ?? []).map((b, i) => (
              <div key={i} className="card soft stack">
                <div className="row">
                  <input type="number" aria-label="開始秒" step={0.5} min={0} value={b.from} onChange={(e) => setCut((c) => void (c.beats![i].from = Number(e.target.value) || 0))} />
                  <span>〜</span>
                  <input type="number" aria-label="終了秒" step={0.5} min={0} value={b.to} onChange={(e) => setCut((c) => void (c.beats![i].to = Number(e.target.value) || 0))} />
                  <span className="sub">秒</span>
                  <button className="btn small" onClick={() => setCut((c) => void c.beats!.splice(i, 1))} aria-label="この区切りを削除">
                    ✕
                  </button>
                </div>
                <TextField label="日本語" value={b.textJa} onChange={(v) => setCut((c) => void (c.beats![i].textJa = v), `bj${i}`)} />
                <TextField label="英語（PIXAI・英語出力用）" value={b.textEn ?? ''} onChange={(v) => setCut((c) => void (c.beats![i].textEn = v), `be${i}`)} />
                {p.assetRefs.some((a) => a.kind === 'image') && (
                  <label className="field">
                    <span className="lbl">中間フレーム（任意：この時刻に目指す状態の画像）</span>
                    <select value={b.assetId ?? ''} onChange={(e) => setCut((c) => void (c.beats![i].assetId = e.target.value || undefined))}>
                      <option value="">なし</option>
                      {p.assetRefs.filter((a) => a.kind === 'image').map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
            ))}
            <button className="btn small" onClick={() => setCut((c) => void (c.beats = [...(c.beats ?? []), { from: c.beats?.at(-1)?.to ?? 0, to: Math.min(c.durationSec, (c.beats?.at(-1)?.to ?? 0) + 2), textJa: '' }]))}>
              ＋ 区切りを追加
            </button>
          </Fold>
        )}
      </section>

      <div className="row actions" style={{ justifyContent: 'flex-end' }}>
        {multi && index < p.cuts.length - 1 && (
          <button className="btn" onClick={() => openCut(index + 1)}>
            次のカットへ
          </button>
        )}
        <button className="btn primary" onClick={() => setScreen('output')}>
          出力へ進む
        </button>
      </div>
    </div>
  );
}
