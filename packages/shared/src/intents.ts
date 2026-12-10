// 行動の指針: 宣言に添える「どういうつもりの行動か」。文はしばらず、GM が判定をえらぶ手がかりにする。
// free（自由に）は指針なし。決まった型にはまらない動きや、いくつかの動きをまとめて宣言するときに使う。

export interface Intent {
  id: string;
  name: string;
  /** 画面に出す説明 */
  desc: string;
  /** 使われやすい判定（画面と GM の両方に見せる） */
  checks: string;
  /** 入力欄のうながし */
  ask: string;
  /** 文を書かずに宣言したときの文 */
  fallback: string;
}

export const INTENT_LIST: Intent[] = [
  { id: 'free', name: '自由に', desc: '指針をつけない。型にはまらない動きや、いくつかの動きをまとめて伝えるとき。判定は GM が文から決める。', checks: 'GM が文から決める', ask: '何をする？ 思うままに。', fallback: '' },
  { id: 'investigate', name: '調べる', desc: '物や場所を、手に取り目を凝らして調べる。', checks: '〈調査〉〈知覚〉', ask: '何を調べる？（書かなければ、あたりを調べる）', fallback: 'あたりを調べる。' },
  { id: 'recall', name: '思い出す', desc: '見聞きしたこと・学んだことから、知識をたぐる。', checks: '〈知識〉〈魔法学〉', ask: '何について思い出す？', fallback: 'いま目の前にあるものについて、知っていることを思い出す。' },
  { id: 'talk', name: '話す・説く', desc: '相手に尋ねる、頼む、説き伏せる、言いくるめる。', checks: '〈交渉〉（尋ねるだけなら判定なし）', ask: 'だれに、何を話す？', fallback: 'その場の相手に話しかけ、事情を尋ねる。' },
  { id: 'insight', name: '見抜く', desc: '相手の嘘や本心、場の空気を見きわめる。', checks: '〈看破〉', ask: 'だれの、何を見抜く？', fallback: '相手の言葉に嘘がないか見きわめる。' },
  { id: 'sneak', name: '忍ぶ', desc: '気づかれぬよう動く、隠れる、尾ける。', checks: '〈隠密〉', ask: 'どこへ、どう忍ぶ？', fallback: '気づかれぬよう、物陰づたいに先へ進む。' },
  { id: 'tinker', name: '細工する', desc: '錠を外す、罠を解く、掏る、仕掛けをいじる。', checks: '〈手先〉', ask: '何に、どんな細工をする？', fallback: '目の前の仕掛けに手を入れる。' },
  { id: 'force', name: '力ずく', desc: '押す、壊す、持ち上げる、登る、泳ぐ。', checks: '〈運動〉', ask: '何を、力でどうする？', fallback: '行く手をはばむものを、力ずくでどける。' },
  { id: 'agile', name: '身軽に', desc: '跳ぶ、すり抜ける、綱を渡る、とっさに身をかわす。', checks: '〈軽業〉', ask: 'どう身をこなす？', fallback: '身軽に跳び越えて先へ進む。' },
  { id: 'tend', name: '手当て', desc: '傷や病を診る、毒を見分ける、亡骸を検める。', checks: '〈手当て〉', ask: 'だれを、何を診る？', fallback: '仲間の傷のぐあいを診る。' },
  { id: 'wild', name: '野を読む', desc: '足跡を追う、道を見つける、獣や天気を読む。', checks: '〈野外〉', ask: '何を追う？ 何を読む？', fallback: '足跡や痕跡をさがして、たどる。' },
  { id: 'help', name: '手伝う', desc: '仲間の行動を手伝う。その技能に習熟していれば、仲間の判定が有利になる。', checks: '判定なし（仲間が有利に）', ask: 'だれの行動を、どう手伝う？', fallback: '仲間の行動を手伝う。' },
  { id: 'move', name: '移動する', desc: '次の場所へ向かう、引き返す、先を急ぐ。', checks: 'ふつうは判定なし', ask: 'どこへ向かう？', fallback: '先へ進む。' },
];

export const INTENTS: Record<string, Intent> = Object.fromEntries(INTENT_LIST.map((i) => [i.id, i]));
