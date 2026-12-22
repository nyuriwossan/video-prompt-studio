// リファレンスシートの作成支援。企画と素材の両方から開く。登録済みのキャラクター情報を初期値に使い、書いた内容は「保存」を押したときだけ登録する。
import { useState } from 'react';
import { useStore, update, setScreen, toast } from '../store';
import { labelJa } from '../engine/elements';
import { EXPRESSIONS, PERSON_TAGS, saveSheetToCharacter, sheetInputFrom, sheetPrompts, SHEETS, type SheetInput, type SheetType } from '../engine/refsheet';
import { Chips, CopyBox, Dialog, Fold, TextField } from './common';

const PERSON_JA: Record<string, string> = { '1girl': '女性（1girl）', '1boy': '男性（1boy）', '1other': '指定しない（1other）' };

export function RefSheetDialog({ characterId, onClose }: { characterId?: string; onClose: () => void }) {
  const p = useStore((s) => s.project)!;
  const [cid, setCid] = useState(characterId ?? p.characters[0]?.id ?? '');
  const [x, setX] = useState<SheetInput>(() => sheetInputFrom(p, p.characters.find((c) => c.id === (characterId ?? p.characters[0]?.id)), 'turnaround'));
  const [feat, setFeat] = useState(() => x.features.join('\n'));
  const patch = (v: Partial<SheetInput>) => setX((o) => ({ ...o, ...v }));
  const input = { ...x, features: feat.split('\n') };
  const out = sheetPrompts(input);
  const ch = p.characters.find((c) => c.id === cid);
  const sheet = SHEETS.find((s) => s.id === x.type)!;
  const pick = (id: string) => {
    setCid(id);
    const n = sheetInputFrom(p, p.characters.find((c) => c.id === id), x.type);
    setX({ ...n, expressions: x.expressions, attach: x.attach });
    setFeat(n.features.join('\n'));
  };
  return (
    <Dialog title="リファレンスシートを作る" onClose={onClose}>
      <div className="stack">
        <p className="sub">キャラクターの見た目をまとめた設定資料です。作っておくと、カットごとに見た目を伝え直さずに済みます。ここではプロンプトだけを作り、画像はお使いの画像生成AIで作ります。作らなくても先に進めます。</p>
        <Chips label="シートの種類" value={[x.type]} options={SHEETS.map((s) => ({ id: s.id, label: s.ja }))} onChange={(v) => v[0] && patch({ type: v[0] as SheetType })} />
        <small>
          {sheet.descJa}。向いているもの：{sheet.useJa}
        </small>
        <label className="field">
          <span className="lbl">キャラクター</span>
          <select aria-label="シートにするキャラクター" value={cid} onChange={(e) => pick(e.target.value)}>
            {p.characters.map((c) => (
              <option key={c.id} value={c.id}>
                {labelJa(p, c)}
              </option>
            ))}
            <option value="">登録せずに書く</option>
          </select>
        </label>
        <TextField label="外見（任意・英語推奨）" multiline value={x.looks} placeholder="例：long silver hair, blue eyes, navy coat" onChange={(v) => patch({ looks: v.slice(0, 3000) })} />
        <TextField label="維持したい特徴（任意・1行に1つ）" multiline value={feat} placeholder={'例：red ribbon on the left side\n例：star-shaped brooch'} onChange={setFeat} />
        {x.type === 'expression' && (
          <div>
            <div className="sub" style={{ marginBottom: 4 }}>
              表情
            </div>
            <Chips label="表情" multi value={x.expressions} options={EXPRESSIONS.map((e) => ({ id: e.id, label: e.ja }))} onChange={(v) => v.length && patch({ expressions: EXPRESSIONS.map((e) => e.id).filter((id) => v.includes(id)) })} />
          </div>
        )}
        <Fold title="画風・人物タグ・名前">
          <div className="stack">
            <TextField label="画風（任意・英語推奨）" value={x.style} onChange={(v) => patch({ style: v.slice(0, 2000) })} />
            <label className="field">
              <span className="lbl">人物タグ（英語タグ形式の先頭に入ります）</span>
              <select aria-label="人物タグ" value={x.person} onChange={(e) => patch({ person: e.target.value as SheetInput['person'] })}>
                {PERSON_TAGS.map((t) => (
                  <option key={t} value={t}>
                    {PERSON_JA[t]}
                  </option>
                ))}
              </select>
            </label>
            <TextField label="名前（日本語の文章に入ります）" value={x.name} onChange={(v) => patch({ name: v.slice(0, 100) })} />
          </div>
        </Fold>
        {ch && (
          <div className="row actions">
            <button
              className="btn small"
              onClick={() => {
                let r = { looksSaved: true };
                update((d) => {
                  const c = d.characters.find((y) => y.id === ch.id);
                  if (c) r = saveSheetToCharacter(c, input);
                });
                toast(r.looksSaved ? 'キャラクターに保存しました' : '特徴を保存しました。外見は英語で書くと保存できます');
              }}
            >
              外見と特徴をキャラクターに保存
            </button>
            <small>保存しなくても、下のプロンプトは使えます。</small>
          </div>
        )}
        {out.omitted.length > 0 && (
          <div className="issue" role="status">
            <b>注意</b>：日本語の内容は、英語タグと英文に入れていません（工房は翻訳できません）：{out.omitted.join('、')}
          </div>
        )}
        <h3 style={{ margin: '6px 0 0' }}>PIXAI・NAI向け（英語タグ）</h3>
        <CopyBox label="英語タグ" text={out.tags} />
        <Fold title="ネガティブ欄に入れるタグ（欄がある場合）">
          <CopyBox label="ネガティブ" text={out.negative} />
        </Fold>
        <h3 style={{ margin: '6px 0 0' }}>ChatGPT・Museなど、画像を添付できるAI向け（文章）</h3>
        <label className="row">
          <input type="checkbox" checked={x.attach} onChange={(e) => patch({ attach: e.target.checked })} />
          <span>元になるキャラクター画像を添付する</span>
        </label>
        <CopyBox label="日本語の文章" text={out.ja} />
        <Fold title="英語の文章">
          <CopyBox label="英語の文章" text={out.en} />
        </Fold>
        <div className="card soft stack" style={{ margin: 0 }}>
          <b>できた画像を登録するには（任意）</b>
          <ol style={{ margin: 0, paddingLeft: 20 }}>
            <li>「素材」で画像を追加する</li>
            <li>画像の種類を「{x.type === 'expression' ? '表情差分' : x.type === 'costume' ? '衣装・小物' : '三面図・設定画'}」にする</li>
            <li>使い方を「外見の参照資料」にする。そのキャラクターが映る全カットに引き継がれます</li>
          </ol>
          <button
            className="btn small"
            onClick={() => {
              onClose();
              setScreen('assets');
            }}
          >
            素材の画面へ
          </button>
          <small>
            複数の姿が並んだ絵なので、動画の1コマ目（開始フレーム）には使わないでください。Muse Video 2の公式ガイドは、1枚の写真より、複数の向きを載せたシートを参照に使うことを勧めています。タグの並びと文章は工房の設計案で、どのAIでも同じ人物になることは保証できません。向きや衣装の左右は、目で確かめてください。
          </small>
        </div>
      </div>
    </Dialog>
  );
}
