// 用語集。決まりのデータから作るので、画面の説明と実際の処理がずれない。
import { CLASSES, CLASS_IDS, FEAT_LIST, ORIGINS, ORIGIN_IDS, SPELL_LIST } from './rules/classes.ts';
import { ABILITIES, ABILITY_INFO, CONDITIONS, CONDITION_IDS, DANGERS, SKILLS, SKILL_IDS, TIERS } from './rules/core.ts';
import { ITEM_LIST, RECIPES, ITEMS } from './rules/items.ts';
import { MONSTER_LIST } from './rules/monsters.ts';

export type GlossaryCategory = '基本' | '能力値' | '技能' | '行動' | '戦闘' | '状態' | '生まれ' | 'クラス' | '特技' | '呪文' | '品物' | '料理' | '敵';

export interface GlossaryEntry {
  /** 'cond:prone'、'skill:stealth' のような鍵 */
  key: string;
  term: string;
  category: GlossaryCategory;
  text: string;
}

const BASICS: Array<[string, string, GlossaryCategory, string]> = [
  ['basic:check', '判定', '基本', 'd20（20 面のサイコロ）をふり、能力値と、習熟していれば習熟ボーナスを足す。合計が難易度以上なら成功。'],
  ['basic:tier', '難易度', '基本', `GM は 5 段から選ぶ: ${TIERS.map((t) => `${t.name} ${t.dc}`).join('／')}。`],
  ['basic:prof', '習熟', '基本', '心得のある技能。判定に習熟ボーナス（Lv1〜4 は +2、Lv5〜8 は +3、Lv9〜10 は +4）を足せる。'],
  ['basic:adv', '有利', '基本', 'd20 を 2 個ふり、高いほうを使う。不利と同時にあれば打ち消しあう。重ならない。'],
  ['basic:dis', '不利', '基本', 'd20 を 2 個ふり、低いほうを使う。有利と同時にあれば打ち消しあう。重ならない。'],
  ['basic:crit', '大成功', '基本', '出目 20。かならず成功し、おまけの良いことが起きる。攻撃ならダメージのサイコロが 2 倍（会心）。'],
  ['basic:fumble', '大失敗', '基本', '出目 1。かならず失敗し、困ったことが起きる。'],
  ['basic:contest', '対抗判定', '基本', '相手も d20 をふり、合計の高いほうが勝つ。隠れる対〈知覚〉、だます対〈看破〉など。'],
  ['basic:hp', 'HP', '基本', '生命力。0 になると気絶する。そのあとどうなるかは、卓の危険度で決まる。'],
  ['basic:mp', 'MP', '基本', '魔力。呪文を使うと減り、大休憩で全回復する。'],
  ['basic:def', '防御値', '基本', '10 + 鎧 + 敏捷（重い鎧は敏捷を足さない）+ 盾。攻撃の合計がこれ以上なら命中。'],
  ['basic:group', '組', '基本', '一緒に行動している仲間。別行動を取ると組が分かれ、物語も相談も組ごとに別になる。別の組で起きたことは、合流して口で伝えるまで分からない。'],
  ['basic:absent', '留守番', '基本', '持ち主がいない冒険者。一行についてはいくが、行動せず、狙われず、傷つかない。報酬は同じだけ受け取る。'],
  ['basic:away', '留守', '基本', '冒険に出ている冒険者は、そのセーブから戻るまでほかの卓に連れていけない。'],
  ['basic:short_rest', '小休憩', '基本', '30 分ほど息をつく。HP が最大の半分まで戻る（それより多ければそのまま）。携帯食を食べると上乗せ。1 場面に 1 度。'],
  ['basic:long_rest', '大休憩', '基本', '安全な場所でひと晩休む。HP と MP が全回復し、重傷も癒える。食材があれば野営の料理を 1 品作れる。'],
  ['basic:xp', '冒険点', '基本', 'シナリオの章を終えるともらえる。「いまのレベル × 3」点でレベルが上がる。'],
  ['basic:death', '死亡判定', '基本', 'HP 0 で迎えた自分の番ごとに d20 をふる。10 以上で成功、3 度成功で安定。3 度しくじると、冒険行では重傷、決死行では死亡。'],
  ['basic:serious', '重傷', '基本', '深手を負って戦線を離れた状態。次の大休憩まで行動できず、その章の金貨が半分になる。'],
  ['basic:story_item', '物語の品', '基本', '手紙や鍵など、数字の効果を持たない品。シナリオが終わると手もとを離れる。'],
  ['basic:meal', '食事', '基本', '宿の献立は出発前に 1 品、最初の大休憩まで効く。野営の料理は次の大休憩まで効く。食事の効果は 1 人に 1 つまでで、あとから食べたほうが残る。'],
  ['act:declare', '宣言', '行動', '自分の冒険者が何をするかを GM に伝える。1 人 1 つ。全員がそろうか、最初の宣言から少し経つと GM が裁く。GM が裁いている・語っているあいだは「次の手」として預けておける。「行動の指針」をえらぶと、どういうつもりの行動かが GM に伝わる（文は書かなくてもよい）。型にはまらない動きや、いくつかの動きをまとめるときは「自由に」のまま書く。'],
  ['act:say', 'セリフ', '行動', '冒険者同士の会話や相談。GM は耳に入れるが、これだけでは物語は進まない。'],
  ['act:help', '手伝う', '行動', '同じ組の仲間の判定を手伝う。その技能に習熟していれば、仲間の判定が有利になる。'],
  ['act:free', '自由行動', '行動', '行動表にない思いつき。GM が使う能力値と難易度を決める。戦闘では、効果は「ダメージ（小 1d6／中 2d6／大 3d6）」「状態を与える」「味方を有利にする」のどれか。'],
  ['combat:order', '行動順', '戦闘', '戦闘の始めに全員が d20 + 敏捷 をふり、高い順に動く。'],
  ['combat:zone', '前衛・後衛', '戦闘', '近接攻撃は相手の前衛にしか届かない。前衛が全員倒れると後衛に届く。弓と呪文はどこでも狙える。'],
  ['combat:turn', '自分の番', '戦闘', '移動 1 回（前衛と後衛の入れかえ）、主行動 1 つ、小行動 1 つ（自分で薬を飲む）ができる。主行動を終えると番が終わる。'],
  ['combat:attack', '攻撃', '戦闘', 'd20 + 能力値 + 習熟 が相手の防御値以上で命中。武器のダメージ + 能力値を与える。'],
  ['combat:defend', '防御', '戦闘', '主行動。次の自分の番まで、自分への攻撃が不利になる。'],
  ['combat:guard', 'かばう', '戦闘', '戦士の特技。味方 1 人への攻撃を、次の自分の番まで代わりに受ける。'],
  ['combat:hide', '隠れる', '戦闘', '主行動。〈隠密〉で標準の判定。成功すると潜伏し、次の攻撃が有利になる。'],
  ['combat:grapple', '組みつく', '戦闘', '主行動。〈運動〉の対抗判定に勝つと、相手を拘束する。'],
  ['combat:shove', '突き倒す', '戦闘', '主行動。〈運動〉の対抗判定に勝つと、相手を転倒させる。'],
  ['combat:flee', '逃げる', '戦闘', '主行動。後衛からなら必ず、前衛からは〈軽業〉か〈運動〉の標準の判定で戦いを離れる。全員が離れると戦闘は終わる。'],
];

let cache: GlossaryEntry[] | null = null;

export function glossary(): GlossaryEntry[] {
  if (cache) return cache;
  const out: GlossaryEntry[] = BASICS.map(([key, term, category, text]) => ({ key, term, category, text }));
  for (const d of DANGERS) out.push({ key: `danger:${d.id}`, term: d.name, category: '基本', text: `${d.tag}。${d.desc} 敵の強さ ×${d.budget}、冒険点 ×${d.xp}。` });
  for (const a of ABILITIES) out.push({ key: `ability:${a}`, term: ABILITY_INFO[a].name, category: '能力値', text: ABILITY_INFO[a].desc });
  for (const s of SKILL_IDS) out.push({ key: `skill:${s}`, term: SKILLS[s].name, category: '技能', text: `${SKILLS[s].desc}（${ABILITY_INFO[SKILLS[s].ability].name}）` });
  for (const c of CONDITION_IDS) out.push({ key: `cond:${c}`, term: CONDITIONS[c].name, category: '状態', text: CONDITIONS[c].desc });
  for (const o of ORIGIN_IDS) out.push({ key: `origin:${o}`, term: ORIGINS[o].name, category: '生まれ', text: `${ORIGINS[o].trait}: ${ORIGINS[o].desc}` });
  for (const c of CLASS_IDS) {
    const d = CLASSES[c];
    out.push({ key: `class:${c}`, term: d.name, category: 'クラス', text: `${d.desc} HP ${d.hp}（レベルごとに +${d.hpPerLevel}）。得意技能: ${d.skills.map((s) => SKILLS[s].name).join('・')}。${d.casting ? `呪文は${ABILITY_INFO[d.casting].name}で唱える。` : ''}` });
  }
  for (const f of FEAT_LIST) out.push({ key: `feat:${f.id}`, term: f.name, category: '特技', text: `${f.desc}（${f.cls ? CLASSES[f.cls].name : '共通'}・Lv${f.level}〜）` });
  for (const s of SPELL_LIST) out.push({ key: `spell:${s.id}`, term: s.name, category: '呪文', text: `${s.desc}（MP ${s.mp}・${s.cls.map((c) => CLASSES[c].name).join('／')}・Lv${s.level}〜）` });
  for (const i of ITEM_LIST) out.push({ key: `item:${i.id}`, term: i.name, category: '品物', text: `${i.desc}${i.price > 0 ? `（${i.price} 金貨）` : '（店では買えない）'}` });
  for (const r of RECIPES) out.push({ key: `recipe:${r.id}`, term: r.name, category: '料理', text: `${ITEMS[r.ingredients[0]]!.name} + ${ITEMS[r.ingredients[1]]!.name}。${r.flavor} 効果: ${r.effect}（大成功: ${r.greatEffect}）。` });
  for (const m of MONSTER_LIST) out.push({ key: `monster:${m.id}`, term: m.name, category: '敵', text: `${m.desc} 強さ ${m.power}、防御値 ${m.def}、攻撃 +${m.atk}（${m.dmg}）${m.special ? `、${m.special.name}` : ''}。` });
  cache = out;
  return out;
}

export function glossaryEntry(key: string): GlossaryEntry | undefined {
  return glossary().find((e) => e.key === key);
}
