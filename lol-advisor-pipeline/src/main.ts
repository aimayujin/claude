import * as fs from "fs";
import * as path from "path";
import { collectMatches } from "./fetch";
import { analyzeMatches } from "./analyze";

async function main() {
  // ── 設定 ──────────────────────────────────────
  const OPTIONS = {
    maxSummoners: 30,         // まず30人でテスト（API制限に注意）
    matchesPerSummoner: 15,   // 1人15試合
    delayMs: 1300,            // リクエスト間隔
  };
  // ────────────────────────────────────────────

  const outputDir = path.join(__dirname, "../output");
  if (!fs.existsSync(outputDir)) fs.mkdirSync(outputDir, { recursive: true });

  // 1. マッチ収集
  const matches = await collectMatches(OPTIONS);

  // 2. 分析
  const stats = analyzeMatches(matches);

  // 3. 保存
  const outPath = path.join(outputDir, "champion_stats.json");
  fs.writeFileSync(outPath, JSON.stringify(stats, null, 2));
  console.log(`\n✅ Saved to ${outPath}`);

  // サマリー表示
  const sorted = Object.entries(stats)
    .flatMap(([champ, d]) =>
      Object.entries(d.winrate).map(([role, wr]) => ({ champ, role, wr, games: d.games[role] }))
    )
    .sort((a, b) => b.wr - a.wr)
    .slice(0, 10);

  console.log("\n=== Top 10 Win Rates ===");
  sorted.forEach(({ champ, role, wr, games }) =>
    console.log(`  ${champ.padEnd(20)} ${role.padEnd(10)} ${wr}%  (${games} games)`)
  );
}

main().catch(console.error);
