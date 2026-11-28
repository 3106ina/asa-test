// 朝の英単語テスト：単語データと初期設定
// 単語は本（中学英単語ターゲット1800）の番号順に { no: 番号, en: "英単語", ja: "意味" } で並べる。
// 複数のつづりを正解にするときは "color / colour" のように / で区切る。
// SETTINGS.version を上げると、iPad側の範囲設定がこのファイルの値に置き換わる。

window.SETTINGS = {
  version: 1,
  start: 1,
  end: 100,
  newCount: 7,
  reviewCount: 3,
  hint: "first-len",
  autoExpand: true,
  expandStep: 50
};

window.WORDS = [
];
