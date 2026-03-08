import axios from "axios";
import * as dotenv from "dotenv";
dotenv.config();

const API_KEY = process.env.RIOT_API_KEY!;
const REGION = process.env.REGION || "jp1";           // サーバー (jp1)
const MATCH_REGION = process.env.MATCH_REGION || "asia"; // マッチデータ (asia)

// レートリミット対策：指定ミリ秒待機
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// 汎用GETラッパー（リトライ付き）
async function riotGet<T>(url: string, retries = 3): Promise<T> {
  for (let i = 0; i < retries; i++) {
    try {
      const res = await axios.get<T>(url, {
        headers: { "X-Riot-Token": API_KEY },
      });
      return res.data;
    } catch (err: any) {
      if (err.response?.status === 429) {
        // レートリミット → 待って再試行
        const wait = parseInt(err.response.headers["retry-after"] || "10") * 1000;
        console.log(`  Rate limited. Waiting ${wait / 1000}s...`);
        await sleep(wait);
      } else if (err.response?.status === 404) {
        throw new Error(`404: ${url}`);
      } else {
        console.error(`  Error (attempt ${i + 1}):`, err.response?.status, err.message);
        if (i === retries - 1) throw err;
        await sleep(2000);
      }
    }
  }
  throw new Error("Max retries exceeded");
}

// ── Challenger/GrandMaster リーグのサマナーIDリスト取得 ──
export async function getTopSummonerIds(tier: "challenger" | "grandmaster" | "master" = "grandmaster"): Promise<string[]> {
  type LeagueEntry = { summonerId: string; leaguePoints: number };
  type LeagueResponse = { entries: LeagueEntry[] };

  const url = `https://${REGION}.api.riotgames.com/lol/league/v4/${tier}leagues/by-queue/RANKED_SOLO_5x5`;
  const data = await riotGet<LeagueResponse>(url);
  return data.entries.map((e) => e.summonerId);
}

// ── サマナーID → PUUID 変換 ──
export async function getPuuidBySummonerId(summonerId: string): Promise<string> {
  type Summoner = { puuid: string; name: string };
  const url = `https://${REGION}.api.riotgames.com/lol/summoner/v4/summoners/${summonerId}`;
  const data = await riotGet<Summoner>(url);
  return data.puuid;
}

// ── PUUID → 直近マッチIDリスト ──
export async function getMatchIds(puuid: string, count = 20): Promise<string[]> {
  const url = `https://${MATCH_REGION}.api.riotgames.com/lol/match/v5/matches/by-puuid/${puuid}/ids?queue=420&count=${count}`;
  return riotGet<string[]>(url);
}

// ── マッチID → マッチ詳細 ──
export interface Participant {
  championName: string;
  teamPosition: string;   // "TOP" | "JUNGLE" | "MIDDLE" | "BOTTOM" | "UTILITY"
  win: boolean;
  teamId: number;         // 100 or 200
  puuid: string;
}

export interface MatchDetail {
  matchId: string;
  participants: Participant[];
}

export async function getMatchDetail(matchId: string): Promise<MatchDetail> {
  type RiotMatch = {
    info: {
      participants: {
        championName: string;
        teamPosition: string;
        win: boolean;
        teamId: number;
        puuid: string;
      }[];
    };
  };

  const url = `https://${MATCH_REGION}.api.riotgames.com/lol/match/v5/matches/${matchId}`;
  const data = await riotGet<RiotMatch>(url);
  return {
    matchId,
    participants: data.info.participants.map((p) => ({
      championName: p.championName,
      teamPosition: p.teamPosition,
      win: p.win,
      teamId: p.teamId,
      puuid: p.puuid,
    })),
  };
}

// ── まとめてマッチを取得するメイン関数 ──
export async function collectMatches(options: {
  maxSummoners?: number;   // 何人分のサマナーを処理するか
  matchesPerSummoner?: number; // 1人あたり何試合取るか
  delayMs?: number;        // リクエスト間の待機時間(ms)
}): Promise<MatchDetail[]> {
  const {
    maxSummoners = 20,
    matchesPerSummoner = 10,
    delayMs = 1300, // development keyは100req/2min ≒ 1.2s間隔
  } = options;

  console.log(`\n=== Match Collection Start ===`);
  console.log(`Summoners: ${maxSummoners}, Matches/summoner: ${matchesPerSummoner}`);

  // 1. GrandMasterのサマナーID取得
  console.log("\n[1/4] Fetching GrandMaster summoners...");
  const summonerIds = await getTopSummonerIds("grandmaster");
  const targets = summonerIds.slice(0, maxSummoners);
  console.log(`  Got ${summonerIds.length} summoners, using ${targets.length}`);
  await sleep(delayMs);

  // 2. PUUID変換
  console.log("\n[2/4] Converting to PUUIDs...");
  const puuids: string[] = [];
  for (const [i, id] of targets.entries()) {
    try {
      const puuid = await getPuuidBySummonerId(id);
      puuids.push(puuid);
      process.stdout.write(`\r  ${i + 1}/${targets.length}`);
      await sleep(delayMs);
    } catch {
      // 404は無視
    }
  }
  console.log(`\n  Got ${puuids.length} PUUIDs`);

  // 3. マッチIDを収集（重複除去）
  console.log("\n[3/4] Collecting match IDs...");
  const matchIdSet = new Set<string>();
  for (const [i, puuid] of puuids.entries()) {
    try {
      const ids = await getMatchIds(puuid, matchesPerSummoner);
      ids.forEach((id) => matchIdSet.add(id));
      process.stdout.write(`\r  ${i + 1}/${puuids.length} (${matchIdSet.size} unique matches)`);
      await sleep(delayMs);
    } catch {
      // skip
    }
  }
  console.log(`\n  Total unique matches: ${matchIdSet.size}`);

  // 4. マッチ詳細を取得
  console.log("\n[4/4] Fetching match details...");
  const matches: MatchDetail[] = [];
  const matchIds = [...matchIdSet];
  for (const [i, matchId] of matchIds.entries()) {
    try {
      const detail = await getMatchDetail(matchId);
      matches.push(detail);
      process.stdout.write(`\r  ${i + 1}/${matchIds.length}`);
      await sleep(delayMs);
    } catch {
      // skip
    }
  }
  console.log(`\n  Fetched ${matches.length} matches`);
  return matches;
}
