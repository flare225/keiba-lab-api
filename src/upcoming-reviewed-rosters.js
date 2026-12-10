// Public facts reviewed on 2026-10-26. This is a selected candidate list,
// not the complete special registration, confirmed entries, or a formal card.
const runners=[['クロワデュノール',4],['マスカレードボール',4],['ダノンデサイル',5],['レガレイラ',5],['シェイクユアハート',6],['セイウンハーデス',7],['コスモキュランダ',5],['リアライズシリウス',3],['ジョバンニ',4],['ホウオウビスケッツ',6]].map(([horseName,age])=>({horseName,age}));
export const UPCOMING_REVIEWED_ROSTERS=[{
 naturalPreparation:true,
 snapshotId:'jra-featured-candidates-20261101-tokyo11-reviewed-20261026-v1',
 record:{date:'2026-11-01',venue:'東京',raceNo:11,raceName:'天皇賞（秋）',provider:'JRA',kind:'expected-runners',sourceUrl:'https://www.jra.go.jp/keiba/g1/akiten/horse.html',officialHorsePage:'https://www.jra.go.jp/keiba/g1/akiten/horse.html',observedAt:'2026-10-26T07:05:55.000Z',
 sourceText:'JRA 2026年11月1日 東京 天皇賞（秋）出走馬情報。2026-10-26に馬名・年齢を照合した選抜紹介10頭。全登録馬を網羅する名簿ではなく、出走未確定。記事の意見・能力評価・過去成績の説明は採点入力へ転記しない。馬番・枠番・騎手・斤量は未確定。元HTMLは保存しておらず、この照合記録のSHAは元HTMLのSHAではない。\n'+runners.map(r=>r.horseName+' '+r.age+'歳').join('\n'),runners}
},...[
 {raceNo:9,venue:'京都',raceName:'北野特別',raceId:'202608041009',sourceUrl:'https://race.netkeiba.com/race/shutuba.html?race_id=202608041009',entries:[['オメガインペリアル',5],['カムアップローゼス',3],['キタサンハナビラ',4],['サイモンルモンド',9],['スカイスプレンダー',3],['スターリングアップ',5],['ダイヤモンドハンズ',6],['ダノンカゼルタ',4],['ビッグデイメイク',4],['ホウオウタイタン',4],['ミカエルパシャ',5]]},
 {raceNo:10,venue:'東京',raceName:'国立特別',raceId:'202605041010',sourceUrl:'https://race.netkeiba.com/race/shutuba.html?race_id=202605041010&rf=race_submenu',entries:[['キシダンチョウ',3],['クールデイトナ',3],['ケイケイ',5],['シャイニースイフト',6],['シャンソンドール',4],['シャンパンマーク',5],['ジーベック',5],['パワースナッチ',4],['フジガイフウ',3],['ブライティアダイヤ',5],['ポペット',3],['ホークマン',5]]}
].map(s=>{const runners=s.entries.map(([horseName,age])=>({horseName,age})),sourceUrl=s.sourceUrl;return{
 naturalPreparation:true,snapshotId:'netkeiba-expected-'+s.raceId+'-reviewed-20261026-v1',
 record:{date:'2026-10-31',venue:s.venue,raceNo:s.raceNo,raceName:s.raceName,provider:'netkeiba',kind:'expected-runners',sourceUrl,observedAt:'2026-10-26T07:38:46.000Z',
 sourceText:'2026年10月31日 '+s.venue+s.raceNo+'R '+s.raceName+'。補助サイト掲載'+runners.length+'頭の馬名・年齢を照合。全登録馬を網羅する名簿ではなく、出走未確定候補。JRA正式照合済みではない。枠番・馬番・騎手・斤量・オッズ・第三者印は採用しない。元HTML未保存で、この照合記録SHAは元HTMLのSHAではない。\n'+runners.map(r=>r.horseName+' '+r.age+'歳').join('\n'),runners}
};})];

// Supplemental candidate expansion reviewed from the named news list and linked
// profiles. Preserve the original JRA ten-horse snapshot and its provenance.
const additionalTenno=[['エルトンバローズ',6,'2020100680'],['サクラファレル',4,'2022104094'],['シャンパンカラー',6,'2020103075'],['ジュンブロッサム',7,'2019105118'],['タガノデュード',5,'2021106548'],['ネブラディスク',4,'2022105140'],['レディネス',4,'2022104416']];
UPCOMING_REVIEWED_ROSTERS.push({naturalPreparation:true,snapshotId:'netkeiba-tenno-17-reviewed-20261028-v1',record:{
 date:'2026-11-01',venue:'東京',raceNo:11,raceName:'天皇賞（秋）',provider:'netkeiba',kind:'expected-runners',
 sourceUrl:'https://own.netkeiba.com/news/news_detail.html?id=345637',observedAt:'2026-10-28T11:30:00.000Z',
 officialHorsePage:'https://www.jra.go.jp/keiba/g1/akiten/horse.html',
 sourceText:'11月1日 東京 天皇賞（秋）候補17頭。netkeiba独自想定・出走未確定。記事公開2026-10-16 18:35 JST。10/28に記事実名とリンク先プロフィールを照合。年齢はプロフィール生年と対象年から照合。JRA公式確定名簿ではない。元HTML未保存、この記録SHAは元HTML SHAではない。騎手・枠馬番・記事印・記事成績は採点へ転記しない。\n'+runners.map(r=>r.horseName+' '+r.age+'歳').join('\n')+'\n'+additionalTenno.map(([name,age,id])=>name+' '+age+'歳 https://own.netkeiba.com/db/horse.html?id='+id).join('\n'),
 runners:[...runners,...additionalTenno.map(([horseName,age])=>({horseName,age}))]
}});

// December 5 Naruo Kinen. Netkeiba's published list is explicitly an
// unconfirmed expected lineup; the JRA special-registration roster is not yet
// available at review time. Horse numbers, frames, and jockey guesses are not
// carried into LABO. Ages were checked against the linked horse profiles.
const naruoEntries=[
 ['ガイアメンテ',5,'2021105808'],['キープカルム',5,'2021105119'],['ゴンバデカーブース',5,'2021104825'],
 ['サトノシャイニング',4,'2022101420'],['サフィラ',5,'2021105541'],['ジャスティンビスタ',3,'2023102807'],
 ['ショウナンマグマ',7,'2019104998'],['ゾロアストロ',3,'2023106850'],['デビットバローズ',7,'2019104878'],
 ['ファーヴェント',5,'2021104893'],['ブエナオンダ',5,'2021105454'],['ホウオウビスケッツ',6,'2020103941'],
 ['メイショウハチコウ',3,'2023102039'],['ヤマニンブークリエ',4,'2022106611'],['レガーロデルシエロ',5,'2021105661'],
 ['レディネス',4,'2022104416'],['ロードデルレイ',6,'2020100157'],['ロングラン',8,'2018104708']
];
const naruoRunners=naruoEntries.map(([horseName,age])=>({horseName,age}));
UPCOMING_REVIEWED_ROSTERS.push({naturalPreparation:true,snapshotId:'netkeiba-naruo-20261205-expected-20261129-v1',record:{
 date:'2026-12-05',venue:'阪神',raceNo:11,raceName:'鳴尾記念',provider:'netkeiba',kind:'expected-runners',
 sourceUrl:'https://news.netkeiba.com/?no=349931&pid=news_view',
 observedAt:'2026-11-29T12:00:00.000Z',rosterCoverage:{observedRunnerCount:18,declaredRunnerCount:18,complete:true},
 sourceText:'netkeiba 2026年11月27日18:25公開「鳴尾記念想定馬・騎手」から想定18頭を転記。記事自身がnetkeiba独自想定で確定情報ではない・変更の可能性ありと明記。JRA公式の特別登録名簿は未確認であり、正式出走馬・枠番・馬番ではない。馬齢は2026年11月29日に同馬プロフィールの生年を照合して2026年基準で記録。騎手・予想印・人気は取り込まない。元記事HTML・プロフィールHTMLは保存しておらず、この記録SHAは原典HTMLのSHAではない。\n'+naruoEntries.map(([name,age,id])=>`${name} ${age}歳 https://db.netkeiba.com/horse/${id}/`).join('\n'),runners:naruoRunners
}});

// December 6 Champions Cup. JRA's November 23 special-registration PDF is a
// complete registration snapshot (19 registered, 16 places), not a final card.
const championsEntries=[
 ['ルヴァレドクール',4],['ロードクロンヌ',5],['ウィルソンテソーロ',7],['ミッキーファイト',5],
 ['ダブルハートボンド',5],['シルバーレシオ',3],['テンカジョウ',5],['ヴァルツァーシャル',7],
 ['ダノンフィーゴ',4],['ムルソー',5],['ラムジェット',5],['ペリエール',6],['パイロマンサー',3],
 ['バトルクライ',7],['ドンインザムード',4],['カズタンジャー',5],['ハピ',7],['ヘニーガイスト',4],['リビアングラス',6]
];
const championsRunners=championsEntries.map(([horseName,age])=>({horseName,age}));
UPCOMING_REVIEWED_ROSTERS.push({naturalPreparation:true,snapshotId:'jra-champions-cup-20261206-registration-20261123-v1',record:{
 date:'2026-12-06',venue:'中京',raceNo:11,raceName:'チャンピオンズカップ',provider:'JRA',kind:'special-registration',
 sourceUrl:'https://www.jra.go.jp/keiba/tokubetsu/pdf/2026/cc.pdf',
 observedAt:'2026-11-29T12:00:00.000Z',rosterCoverage:{observedRunnerCount:19,declaredRunnerCount:19,complete:true},
 sourceText:'JRA 出走馬決定順一覧（特別登録）2026年11月23日発表。2026年第4回中京第2日第11競走・チャンピオンズカップ（GI）ダート1800m、特別登録19頭、出走可能16頭。これは登録馬一覧であり正式出走馬・枠番・馬番ではない。PDFテキスト抽出で「ヴァルアーシャル」と読める箇所は、同じJRA公式の特別登録レーティング順位ページの表記「ヴァルツァーシャル」と照合し、この名称を採用。優先順位・賞金・斤量・記事評価は予想特徴に転記しない。元PDFは保存しておらず、この記録SHAは原典PDFのSHAではない。\n'+championsEntries.map(([name,age])=>`${name} ${age}歳`).join('\n')+'\nJRA公式レーティング照合: https://www.jra.go.jp/news/tokubetsu/2026cc.html',runners:championsRunners
}});

// December 12/13 main-race preparation. Netkeiba is a supplemental candidate
// roster only; it is not a JRA formal card. Names/ages were checked against the
// currently published race entry pages on 2026-12-10. No draw, horse number,
// jockey, weight, odds, or third-party marks are imported.
const winterMainRosters=[
 {date:'2026-12-12',venue:'中京',raceNo:11,raceName:'中日新聞杯',raceId:'202607040311',entries:[
  ['アスクセクシーモア',4],['アラタマフェーヴル',5],['ヴェローチェエラ',5],['キングスコール',4],['キングズパレス',7],['グランディア',7],['サヴォアフェール',3],['サクラファレル',4],['シャイニングソード',5],['ジーティーアダマン',4],['セキトバイースト',5],['ナムラエイハブ',5],['バルナバ',4],['マテンロウレオ',7],['ミッキーゴールド',4],['ライヒスアドラー',3],['レディーヴァリュー',5],['レーゼドラマ',4]
 ]},
 {date:'2026-12-13',venue:'中山',raceNo:11,raceName:'カペラステークス',raceId:'202606050411',entries:[
  ['アスタールフナ',4],['インビンシブルパパ',5],['エコロアゼル',4],['エコロレーヴ',3],['ガビーズシスター',5],['クラスペディア',4],['クロジシジョー',7],['ゲイルライダー',4],['サンライズアムール',7],['ジョーローリット',5],['ドラゴンウェルズ',4],['ドンアミティエ',6],['ナムラフランク',7],['ヒルノドゴール',5],['ブレーザー',5],['ベストグリーン',3],['マーゴットゲイン',4],['モズナナスター',4],['モンドプリューム',6],['ヤマニンチェルキ',4],['ユキマル',6],['ヨリノレジェンド',4]
 ]}
];
for(const race of winterMainRosters){
 const runners=race.entries.map(([horseName,age])=>({horseName,age}));
 const sourceUrl='https://race.netkeiba.com/race/shutuba.html?race_id='+race.raceId;
 UPCOMING_REVIEWED_ROSTERS.push({naturalPreparation:true,snapshotId:'netkeiba-'+race.raceId+'-reviewed-20261210-v1',record:{
  date:race.date,venue:race.venue,raceNo:race.raceNo,raceName:race.raceName,provider:'netkeiba',kind:'expected-runners',
  sourceUrl,observedAt:'2026-12-10T05:00:00.000Z',
  sourceText:'netkeiba掲載の対象レース出走候補一覧を2026-12-10 14:00 JSTに照合。掲載された馬名・年齢のみを候補名簿として記録。JRA正式出馬表・枠順・馬番の代替ではない。登録取消・除外等による変更の可能性があるため、全頭確定・網羅の保証は付けない。騎手・斤量・オッズ・予想印・馬番・枠番は採用しない。元HTMLは保存しておらず、この記録SHAは原典HTMLのSHAではない。\\n'+race.entries.map(([name,age])=>name+' '+age+'歳').join('\\n'),
  runners
 }});
}
