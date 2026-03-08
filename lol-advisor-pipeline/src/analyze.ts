import { MatchDetail, Participant } from "./fetch";

// ロール名をアプリの形式に正規化
const normalizeRole = (pos: string): string => {
  const map: Record<string, string> = {
    TOP: "Top",
    JUNGLE: "Jungle",
    MIDDLE: "Mid",
    BOTTOM: "Bot",
    UTILITY: "Support",
  };
  return map[pos] ?? pos;
};

// ティアを勝率から算出
const toTier = (wr: number): string => {
  if (wr >= 54) return "S";
  if (wr >= 52) return "A";
  if (wr >= 50) return "B";
  if (wr >= 48) return "C";
  return "D";
};

// ── 集計用の中間データ型 ──
interface RoleStats {
  wins: number;
  games: number;
}

interface MatchupStats {
  wins: number;
  games: number;
}

interface SynergyStats {
  wins: number;
  games: number;
}

// ── 最終出力型 ──
export interface ChampionStat {
  winrate: Record<string, number>;        // { "Mid": 52.1 }
  tier: Record<string, string>;           // { "Mid": "A" }
  games: Record<string, number>;          // { "Mid": 1234 }
  matchups: Record<string, Record<string, number>>;  // { "Mid": { "Zed": +4.2 } }
  synergies: Record<string, Record<string, number>>; // { "Mid": { "Malphite": 8.1 } }
  roles: string[];
}

export type ChampionStats = Record<string, ChampionStat>;

export function analyzeMatches(matches: MatchDetail[]): ChampionStats {
  // 集計用マップ
  const roleStats   = new Map<string, Map<string, RoleStats>>();    // champ → role → stats
  const matchupStats = new Map<string, Map<string, Map<string, MatchupStats>>>(); // champ → role → enemy → stats
  const synergyStats = new Map<string, Map<string, Map<string, SynergyStats>>>(); // champ → role → ally → stats

  const getOrSet = <K, V>(map: Map<K, V>, key: K, defaultVal: () => V): V => {
    if (!map.has(key)) map.set(key, defaultVal());
    return map.get(key)!;
  };

  console.log(`\nAnalyzing ${matches.length} matches...`);

  for (const match of matches) {
    const ps = match.participants.filter(
      (p) => p.teamPosition && p.championName
    );

    for (const p of ps) {
      const champ = p.championName;
      const role = normalizeRole(p.teamPosition);

      // 勝率集計
      const champRoles = getOrSet(roleStats, champ, () => new Map());
      const rs = getOrSet(champRoles, role, () => ({ wins: 0, games: 0 }));
      rs.games++;
      if (p.win) rs.wins++;

      // 同じレーンの敵（=対面）を探す
      const enemy = ps.find(
        (e) => e.teamId !== p.teamId && e.teamPosition === p.teamPosition
      );
      if (enemy) {
        const champMatchups = getOrSet(matchupStats, champ, () => new Map());
        const roleMatchups  = getOrSet(champMatchups, role, () => new Map());
        const ms = getOrSet(roleMatchups, enemy.championName, () => ({ wins: 0, games: 0 }));
        ms.games++;
        if (p.win) ms.wins++;
      }

      // 味方（同チーム）全員とのシナジー
      const allies = ps.filter(
        (a) => a.teamId === p.teamId && a.puuid !== p.puuid
      );
      for (const ally of allies) {
        const champSyn = getOrSet(synergyStats, champ, () => new Map());
        const roleSyn  = getOrSet(champSyn, role, () => new Map());
        const ss = getOrSet(roleSyn, ally.championName, () => ({ wins: 0, games: 0 }));
        ss.games++;
        if (p.win) ss.wins++;
      }
    }
  }

  // ── 結果を整形 ──
  const result: ChampionStats = {};

  for (const [champ, roleMap] of roleStats.entries()) {
    const winrate: Record<string, number> = {};
    const tier: Record<string, string>    = {};
    const games: Record<string, number>   = {};
    const roles: string[]                 = [];

    for (const [role, stats] of roleMap.entries()) {
      if (stats.games < 10) continue; // サンプル少なすぎは除外
      const wr = Math.round((stats.wins / stats.games) * 1000) / 10;
      winrate[role] = wr;
      tier[role]    = toTier(wr);
      games[role]   = stats.games;
      roles.push(role);
    }

    if (roles.length === 0) continue;

    // マッチアップスコア（自分の勝率 - 50%を基準にしたスコア）
    const matchups: Record<string, Record<string, number>> = {};
    const champMatchups = matchupStats.get(champ);
    if (champMatchups) {
      for (const [role, roleMatchups] of champMatchups.entries()) {
        matchups[role] = {};
        for (const [enemy, ms] of roleMatchups.entries()) {
          if (ms.games < 5) continue;
          const wr = ms.wins / ms.games;
          // +10 〜 -10 のスコアに正規化
          matchups[role][enemy] = Math.round((wr - 0.5) * 20 * 10) / 10;
        }
      }
    }

    // シナジースコア（50%基準）
    const synergies: Record<string, Record<string, number>> = {};
    const champSyn = synergyStats.get(champ);
    if (champSyn) {
      for (const [role, roleSyn] of champSyn.entries()) {
        synergies[role] = {};
        for (const [ally, ss] of roleSyn.entries()) {
          if (ss.games < 5) continue;
          const wr = ss.wins / ss.games;
          synergies[role][ally] = Math.round((wr - 0.5) * 20 * 10) / 10;
        }
      }
    }

    result[champ] = { winrate, tier, games, matchups, synergies, roles };
  }

  console.log(`  Champions analyzed: ${Object.keys(result).length}`);
  return result;
}
