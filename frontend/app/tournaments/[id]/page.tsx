"use client";

import { useEffect, useMemo, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import NavBar from "@/components/NavBar";
import BracketTree from "@/components/BracketTree";
import SwissSchedule from "@/components/SwissSchedule";
import GameDetailPanel from "@/components/GameDetailPanel";
import TournamentNotificationManager from "@/components/TournamentNotificationManager";
import { tournamentApi, teamApi, matchApi, resultSubmissionApi, authApi, liveApi, LiveStreamVO } from "@/lib/api";
import GameRecordWizard from "@/components/GameRecordWizard";
import LivePlayer from "@/components/LivePlayer";
import MatchVideos from "@/components/MatchVideos";
import StartLiveButton from "@/components/StartLiveButton";
import { getUser, isLoggedIn, getRefereeMode } from "@/lib/auth";
import { useConfirm, useNotify } from "@/components/DialogProvider";

const STATUS_MAP = {
  SETUP: "筹备中",
  REGISTRATION: "报名中",
  PROGRESSION: "进行中",
  ENDED: "已结束",
};
const STATUS_COLOR = {
  SETUP: "text-zinc-400",
  REGISTRATION: "text-blue-400",
  PROGRESSION: "text-green-400",
  ENDED: "text-yellow-400",
};

const FORMAT_LABEL = {
  SINGLE_ELIM: "单败淘汰",
  DOUBLE_ELIM: "双败淘汰",
  SWISS_ELIM: "瑞士轮",
  SINGLE_RR: "单循环",
  DOUBLE_RR: "双循环",
};

const PLAYER_SORT_COLUMNS = [
  { key: "acs", label: "ACS" },
  { key: "kd", label: "K/D" },
  { key: "kpr", label: "KPR" },
  { key: "firstBloodRate", label: "首杀率" },
  { key: "survivalRate", label: "存活率" },
  { key: "assistsPerRound", label: "回合助攻" },
];

export default function TournamentDetailPage() {
  const { id } = useParams();
  const router = useRouter();
  const [tournament, setTournament] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState("");
  const [detailMatch, setDetailMatch] = useState<any>(null);
  const [detailGames, setDetailGames] = useState<any[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);
  const [playerStats, setPlayerStats] = useState<any[]>([]);
  const [playerStatsLoading, setPlayerStatsLoading] = useState(false);
  const [playerSortKey, setPlayerSortKey] = useState("acs");
  const [playerSortDir, setPlayerSortDir] = useState<"asc" | "desc">("desc");
  const [showTeamPicker, setShowTeamPicker] = useState(false);
  const [captainTeams, setCaptainTeams] = useState<any[]>([]);
  const [submitMatch, setSubmitMatch] = useState<any>(null);
  const [isReferee, setIsReferee] = useState(getUser()?.referee === true);
  const [refereeMode, setRefereeModeState] = useState(getRefereeMode());
  const [mySubmissions, setMySubmissions] = useState<any[]>([]);
  const [myTeamIds, setMyTeamIds] = useState<number[]>([]);
  const [submitChoice, setSubmitChoice] = useState<any>(null);
  const [editSubmission, setEditSubmission] = useState<any>(null);
  const [matchStreams, setMatchStreams] = useState<LiveStreamVO[]>([]);
  const activeStream = matchStreams.find((s) => s.status === "LIVE") || null;

  const currentUser = getUser();
  const ask = useConfirm();
  const notify = useNotify();

  // 申报入口：跟踪本次申报，避免无提示重复申报
  const openSubmitWizard = (m: any) => setSubmitMatch(m);

  /**
   * 本场比赛的队长身份。
   * 一人可同时是多队队长，所以只看这场对阵的两支队伍有没有他当队长的队，
   * 不能只判"他是不是某支队的队长"。
   */
  const isCaptainOfMatch = (m: any) => {
    if (!currentUser || !m) return false;
    return (tournament?.registeredTeams || []).some(
      (rt: any) => rt.captainId === currentUser.id
        && (rt.teamId === m.team1Id || rt.teamId === m.team2Id)
    );
  };

  /** 可申报赛果的身份：裁判（需开启裁判模式）或本场参赛队队长 */
  const canSubmitResult = (m: any) => (isReferee && refereeMode) || isCaptainOfMatch(m);

  /** 我所在的战队是否参加了本赛事 */
  const isParticipating = (tournament?.registeredTeams || []).some(
    (rt: any) => myTeamIds.includes(rt.teamId)
  );
  const handleRefereeSubmit = async (m: any) => {
    // 点击时按需拉取我的申报，避免挂载时异步拉取未完成导致的漏判
    let mine = mySubmissions.find(s => s.matchId === m.id);
    if (!mine) {
      try {
        const res = await resultSubmissionApi.my();
        const list: any[] = res.data.data || [];
        setMySubmissions(list);
        mine = list.find(s => s.matchId === m.id);
      } catch { /* 拉取失败时按后端标记兜底 */ }
    }
    if (mine && mine.status === "PENDING") {
      setSubmitChoice({ match: m, submission: mine });
      return;
    }
    if (m.hasPendingSubmission) {
      notify("该比赛已有申报待审核，无法重复申报", "error");
      return;
    }
    if (mine && mine.status === "APPROVED") {
      const ok = await ask({
        title: "重新申报",
        message: "该场已有通过审核的申报，重新申报审核通过后将覆盖现有结果。确定继续？",
        okText: "继续申报",
        danger: true,
      });
      if (!ok) return;
    }
    openSubmitWizard(m);
  };

  const fetch = () => {
    setLoading(true);
    tournamentApi.detail(Number(id))
      .then((res) => setTournament(res.data.data))
      .catch(() => router.replace("/tournaments"))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    if (!isLoggedIn()) { router.replace("/login"); return; }
    // 刷新裁判标记（localStorage 可能过期）
    authApi.getProfile().then(res => {
      const isRef = res.data.data?.referee === true;
      setIsReferee(isRef);
      if (isRef) {
        resultSubmissionApi.my().then(r => setMySubmissions(r.data.data || [])).catch(() => {});
      }
    }).catch(() => {});
    teamApi.myTeams()
      .then(r => setMyTeamIds((r.data.data || []).map((t: any) => t.id)))
      .catch(() => {});
    fetch();
  }, [id, router]);

  useEffect(() => {
    const handler = (e: Event) => setRefereeModeState((e as CustomEvent).detail === true);
    window.addEventListener("referee-mode-change", handler);
    return () => window.removeEventListener("referee-mode-change", handler);
  }, []);

  useEffect(() => {
    if (!detailMatch) return;
    setDetailLoading(true);
    matchApi.detail(detailMatch.id).then(r => {
      setDetailGames(r.data.data?.games || []);
    }).catch(() => {}).finally(() => setDetailLoading(false));
  }, [detailMatch]);

  useEffect(() => {
    if (!isLoggedIn()) return;
    setPlayerStatsLoading(true);
    tournamentApi.playerStats(Number(id))
      .then((r) => setPlayerStats(r.data.data || []))
      .catch(() => {})
      .finally(() => setPlayerStatsLoading(false));
  }, [id, router]);

  const handleOpenPicker = async () => {
    try {
      const res = await teamApi.myCaptainedTeams();
      setCaptainTeams(res.data.data || []);
      if (!res.data.data || res.data.data.length === 0) {
        setMsg("你没有担任队长的战队，请先创建或加入一个战队");
        setTimeout(() => setMsg(""), 3000);
        return;
      }
      setShowTeamPicker(true);
    } catch (e: any) {
      setMsg("获取战队列表失败");
      setTimeout(() => setMsg(""), 3000);
    }
  };

  const handleRegister = async (teamId: number) => {
    if (!tournament) return;
    try {
      await tournamentApi.register(tournament!.id, teamId);
      setMsg("报名成功");
      setShowTeamPicker(false);
      fetch();
    } catch (err: any) {
      setMsg(err.response?.data?.message || "报名失败");
    }
    setTimeout(() => setMsg(""), 3000);
  };

  const refreshStreams = async (matchId: number) => {
    try {
      const res = await liveApi.matchStreams(matchId);
      setMatchStreams(res.data.data || []);
    } catch { /* 忽略 */ }
  };

  // 点开比赛弹窗时拉一次该场的直播记录
  useEffect(() => {
    const id = detailMatch?.id;
    if (!id) { setMatchStreams([]); return; }
    liveApi.matchStreams(id)
      .then((res) => setMatchStreams(res.data.data || []))
      .catch(() => setMatchStreams([]));
  }, [detailMatch?.id]);

  const handleEndLive = async (streamId: number) => {
    const ok = await ask({
      title: "结束直播",
      message: "结束后观众将无法继续观看，确定继续？",
      okText: "确认结束",
      danger: true,
    });
    if (!ok) return;
    try {
      await liveApi.end(streamId);
      notify("直播已结束", "success");
      if (detailMatch) await refreshStreams(detailMatch.id);
    } catch (err: any) {
      notify(err.response?.data?.message || "操作失败", "error");
    }
  };

  const handleUnregister = async () => {
    if (!tournament || !currentUser) return;
    const myTeam = (tournament.registeredTeams ?? []).find(
      (rt: any) => currentUser.id && rt.teamId
    );
    if (!myTeam) return;
    const ok = await ask({ title: "取消报名", message: "确定取消报名？", okText: "确认取消", danger: true });
    if (!ok) return;
    try {
      await tournamentApi.unregister(tournament!.id, myTeam.teamId);
      setMsg("已取消报名");
      fetch();
    } catch (err2: any) {
      setMsg(err2.response?.data?.message || "取消失败");
    }
    setTimeout(() => setMsg(""), 3000);
  };

  const matches = tournament?.matches || [];

  const sortedPlayerStats = useMemo(() => {
    const arr = [...playerStats];
    const dir = playerSortDir === "asc" ? 1 : -1;
    arr.sort((a, b) => dir * (Number(a[playerSortKey] ?? 0) - Number(b[playerSortKey] ?? 0)));
    return arr;
  }, [playerStats, playerSortKey, playerSortDir]);
  const handlePlayerSort = (key: string) => {
    if (playerSortKey === key) {
      setPlayerSortDir((d) => (d === "desc" ? "asc" : "desc"));
    } else {
      setPlayerSortKey(key);
      setPlayerSortDir("desc");
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-950 max-md:min-h-dvh">
        <NavBar />
        <p className="text-zinc-500">加载中...</p>
      </div>
    );
  }

  if (!tournament) return null;

  return (
    <div className="min-h-screen bg-zinc-950 text-white max-md:min-h-dvh">
      <NavBar />
      <main className="mx-auto max-w-7xl px-8 py-10 max-md:px-4 max-md:py-8">
        <div className="mb-10">
          <div className="flex items-start justify-between gap-6">
            <div className="flex-1">
              <h1 className="text-4xl font-black tracking-tight">{tournament.name}</h1>
              {tournament.description && (
                <p className="mt-2 text-zinc-400">{tournament.description}</p>
              )}
            </div>
            <div className="flex flex-col items-end gap-2 flex-shrink-0">
              {isParticipating && tournament.status === "PROGRESSION" ? (
                <span className="rounded-full border border-red-500/40 bg-red-600/20 px-4 py-1.5 text-sm font-medium text-red-400">
                  参与中
                </span>
              ) : (
                <span className={"rounded-full px-4 py-1.5 text-sm font-medium " + (STATUS_COLOR[tournament.status as keyof typeof STATUS_COLOR] || "") + " bg-white/5 border border-white/10"}>
                  {STATUS_MAP[tournament.status as keyof typeof STATUS_MAP]}
                </span>
              )}
              <div className="flex items-center gap-4 text-xs text-zinc-500">
                <span>{tournament.registeredCount}/{tournament.maxTeams} 队</span>
                <span>{FORMAT_LABEL[tournament.format as keyof typeof FORMAT_LABEL] || tournament.format}</span>
                <span>{new Date(tournament.createdAt).toLocaleDateString("zh-CN")}</span>
              </div>
              <Link
                href={`/tournaments/${tournament.id}/videos`}
                className="rounded-lg border border-zinc-700 px-3 py-1 text-xs text-zinc-300 transition hover:border-red-500 hover:text-red-400"
              >
                视频 / 回放 →
              </Link>
            </div>
          </div>
        </div>

        {msg && (
          <div className="mb-6 rounded-lg bg-red-500/10 px-4 py-3 text-sm text-red-400 border border-red-500/20">{msg}</div>
        )}

        {tournament.status === "ENDED" && tournament.championTeamName && (
          <div className="mb-10 mx-auto max-w-3xl rounded-2xl border border-yellow-600/30 bg-gradient-to-br from-yellow-600/10 to-transparent p-8 text-center max-md:p-4">
            <div className="text-5xl mb-3">🏆</div>
            <h2 className="text-2xl font-black text-yellow-400">{tournament.championTeamName}</h2>
            <p className="mt-1 text-sm text-zinc-500">冠军队伍</p>
          </div>
        )}

        <div className="mb-10">
          <TournamentNotificationManager
            tournamentId={Number(id)}
            canManage={currentUser?.role === "ADMIN"}
          />
        </div>

        <div className="grid gap-10 lg:grid-cols-3">
          <section className="lg:col-span-1">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-semibold">报名队伍（{tournament.registeredCount}/{tournament.maxTeams}）</h2>
              {tournament.status === "REGISTRATION" && (
                <div className="flex gap-2">
                  <button onClick={handleOpenPicker}
                    className="rounded-lg bg-red-600 px-4 py-1.5 text-xs font-semibold transition hover:bg-red-700">
                    报名参赛
                  </button>
                  <button onClick={handleUnregister}
                    className="rounded-lg border border-zinc-700 px-4 py-1.5 text-xs text-zinc-300 transition hover:border-red-500 hover:text-red-400">
                    取消报名
                  </button>
                </div>
              )}
            </div>            <div className="space-y-2">
              {(tournament.registeredTeams ?? []).length === 0 ? (
                <p className="text-sm text-zinc-500">暂无报名队伍</p>
              ) : (
                (tournament.registeredTeams ?? []).map((rt: any) => {
                  const mine = myTeamIds.includes(rt.teamId);
                  return (
                  <div key={rt.id}
                    className={"flex items-center justify-between rounded-xl border px-4 py-3 " +
                      (mine ? "border-red-500/40 bg-red-600/5" : "border-zinc-800 bg-zinc-900")}>
                    <div className="flex items-center gap-3">
                      <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-zinc-800 text-xs font-bold text-zinc-400">
                        #{rt.seed}
                      </span>
                      <div>
                        <div className="flex items-center gap-2">
                          <Link href={"/teams/" + rt.teamId} className="font-medium text-sm hover:text-red-400 transition">
                            {rt.teamName}
                          </Link>
                          {mine && tournament.status === "PROGRESSION" && (
                            <span className="rounded bg-red-600/20 px-1.5 py-0.5 text-[10px] font-medium text-red-400">参与中</span>
                          )}
                        </div>
                        <p className="text-xs text-zinc-500">队长：{rt.captainName}</p>
                      </div>
                    </div>
                    <span className="text-xs text-zinc-500">{rt.memberCount} 人</span>
                  </div>
                  );
                })
              )}
            </div>
          </section>

          <section className="lg:col-span-2 overflow-x-auto">
            {(tournament.format === "SINGLE_RR" || tournament.format === "DOUBLE_RR") && (tournament.leagueStandings || []).length > 0 && (
              <div className="mb-6">
                <h2 className="text-lg font-semibold mb-4">常规赛积分</h2>
                <div className="overflow-x-auto rounded-xl border border-zinc-800">
                  <table className="w-full text-sm max-md:min-w-[720px]">
                    <thead>
                      <tr className="border-b border-zinc-800 bg-zinc-900 text-left text-xs text-zinc-500">
                        <th className="px-4 py-3">排名</th>
                        <th className="px-4 py-3">战队</th>
                        <th className="px-4 py-3 text-right">胜</th>
                        <th className="px-4 py-3 text-right">负</th>
                        <th className="px-4 py-3 text-right">净胜局</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(tournament.leagueStandings || []).map((s: any, i: number) => (
                        <tr key={s.teamId} className="border-b border-zinc-800/50 last:border-0">
                          <td className="px-4 py-3 text-zinc-500">{i + 1}</td>
                          <td className="px-4 py-3 font-medium">{s.teamName}</td>
                          <td className="px-4 py-3 text-right text-green-400">{s.wins}</td>
                          <td className="px-4 py-3 text-right text-red-400">{s.losses}</td>
                          <td className="px-4 py-3 text-right text-zinc-400">{s.roundDiff}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
            <div className="mb-8">
              <div className="mb-3">
                <h2 className="text-lg font-semibold">选手数据</h2>
              </div>

              {playerStatsLoading ? (
                <p className="py-6 text-center text-sm text-zinc-500">加载中...</p>
              ) : sortedPlayerStats.length === 0 ? (
                <p className="rounded-xl border border-dashed border-zinc-800 py-8 text-center text-sm text-zinc-500 max-md:py-6">暂无选手数据</p>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-zinc-800">
                  <table className="w-full text-sm max-md:min-w-[720px]">
                    <thead>
                      <tr className="border-b border-zinc-800 bg-zinc-900 text-left text-xs text-zinc-500">
                        <th className="px-4 py-3">#</th>
                        <th className="px-4 py-3">选手</th>
                        <th className="px-4 py-3">战队</th>
                        <th className="px-4 py-3 text-right">场次</th>
                        {PLAYER_SORT_COLUMNS.map((col) => {
                          const isActive = playerSortKey === col.key;
                          const arrow = isActive ? (playerSortDir === "desc" ? "↓" : "↑") : "↕";
                          return (
                            <th key={col.key} className="px-4 py-3 text-right">
                              <button
                                type="button"
                                onClick={() => handlePlayerSort(col.key)}
                                className={"inline-flex items-center gap-1 transition " + (isActive ? "text-white" : "text-zinc-500 hover:text-zinc-300")}
                              >
                                {col.label}
                                <span className={isActive ? "text-red-400" : "text-zinc-600"}>{arrow}</span>
                              </button>
                            </th>
                          );
                        })}
                      </tr>
                    </thead>
                    <tbody>
                      {sortedPlayerStats.map((p: any, idx: number) => (
                        <tr key={p.userId} className="border-b border-zinc-800/50 last:border-0 hover:bg-zinc-900/50">
                          <td className="px-4 py-3 text-zinc-500">{idx + 1}</td>
                          <td className="px-4 py-3 font-medium">
                            {p.userId ? (
                              <div>
                                <Link href={"/career/" + p.userId} className="text-blue-400 hover:text-blue-300 transition">
                                  {p.playerName || "未知"}
                                </Link>
                                {p.gameId && <div className="text-xs text-zinc-500">{p.gameId}</div>}
                              </div>
                            ) : (
                              <span className="text-zinc-400">{p.playerName || "未知"}</span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-zinc-400">{p.teamName || "-"}</td>
                          <td className="px-4 py-3 text-right text-zinc-300">{p.games ?? 0}</td>
                          <td className="px-4 py-3 text-right text-blue-400">{Number(p.acs ?? 0).toFixed(1)}</td>
                          <td className="px-4 py-3 text-right text-green-400">{Number(p.kd ?? 0).toFixed(2)}</td>
                          <td className="px-4 py-3 text-right text-yellow-400">{Number(p.kpr ?? 0).toFixed(2)}</td>
                          <td className="px-4 py-3 text-right text-purple-400">{Number(p.firstBloodRate ?? 0).toFixed(2)}</td>
                          <td className="px-4 py-3 text-right text-cyan-400">{Number(p.survivalRate ?? 0).toFixed(2)}</td>
                          <td className="px-4 py-3 text-right text-orange-400">{Number(p.assistsPerRound ?? 0).toFixed(2)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <h2 className="text-lg font-semibold mb-4">赛程图</h2>
            {tournament.format === "SWISS_ELIM" ? (
              <>
                <SwissSchedule
                  matches={matches}
                  groupName={tournament.groupName}
                  onMatchClick={(m: any) => {
                    if (m.team1Id && m.team2Id) setDetailMatch(m);
                  }}
                />
                {matches.some((m: any) => m.stage !== "SWISS") && (
                  <div className="mt-8">
                    <p className="mb-3 text-sm font-semibold">淘汰赛对阵</p>
                    <BracketTree
                      matches={matches.filter((m: any) => m.stage !== "SWISS")}
                      format={tournament.knockoutFormat || "SINGLE_ELIM"}
                      onMatchClick={(m: any) => {
                        if (m.team1Id && m.team2Id) setDetailMatch(m);
                      }}
                    />
                  </div>
                )}
              </>
            ) : (
              <BracketTree
                matches={matches}
                format={tournament.format}
                onMatchClick={(m: any) => {
                  if (m.team1Id && m.team2Id) setDetailMatch(m);
                }}
              />
            )}
            {tournament.status === "ENDED" && !tournament.championTeamName && (
              <div className="rounded-xl border border-dashed border-zinc-800 py-10 text-center max-md:py-8">
                <p className="text-sm text-zinc-500">赛事已结束，无冠军</p>
              </div>
            )}
          </section>
        </div>
      </main>

      {detailMatch && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 max-md:items-end">
          <div className="w-full max-w-3xl rounded-xl border border-zinc-800 bg-zinc-900 p-6 max-h-[85vh] overflow-y-auto max-md:p-4 safe-bottom max-md:max-h-[92dvh] max-md:overflow-y-auto max-md:rounded-b-none max-md:rounded-t-2xl">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-lg font-semibold">{detailMatch.team1Name || "队伍A"} vs {detailMatch.team2Name || "队伍B"}</h3>
              <button onClick={() => setDetailMatch(null)} className="text-zinc-500 hover:text-white text-xl">&times;</button>
            </div>
            <p className="mb-4 text-xs text-zinc-500">{detailMatch.status === "COMPLETED" ? "已完结" : "进行中"}</p>
            {mySubmissions.find(s => s.matchId === detailMatch.id && s.status === "PENDING") ? (
              <span className="mb-3 inline-block rounded bg-orange-500/10 px-2 py-0.5 text-[10px] text-orange-400">我已申报 · 审核中（点击下方按钮可修改或撤销）</span>
            ) : detailMatch.hasPendingSubmission ? (
              <span className="mb-3 inline-block rounded bg-yellow-500/10 px-2 py-0.5 text-[10px] text-yellow-400">已申报 · 待审核</span>
            ) : null}
            {(isReferee || canSubmitResult(detailMatch)) && (
              <div className="mb-4 flex gap-2 max-md:flex-col">
                {canSubmitResult(detailMatch) && (detailMatch.status === "PENDING" || detailMatch.status === "COMPLETED") && (
                  <button onClick={() => { handleRefereeSubmit(detailMatch); setDetailMatch(null); }}
                    className="flex-1 rounded-lg bg-orange-600 py-2 text-sm font-semibold hover:bg-orange-700 max-md:min-h-11">
                    申报赛果（{isReferee && refereeMode ? "裁判" : "队长"}）
                  </button>
                )}
                {isReferee && (
                  activeStream ? (
                    <button onClick={() => handleEndLive(activeStream.id)}
                      className="flex-1 rounded-lg border border-red-700 py-2 text-sm font-semibold text-red-400 transition hover:bg-red-600/20 max-md:min-h-11">
                      直播中 · 结束直播
                    </button>
                  ) : (
                    <StartLiveButton
                      matchId={detailMatch.id}
                      onStarted={() => refreshStreams(detailMatch.id)}
                      className="flex-1 rounded-lg bg-red-600 py-2 text-sm font-semibold transition hover:bg-red-700 disabled:opacity-50 max-md:min-h-11"
                    />
                  )
                )}
              </div>
            )}

            {activeStream && (
              <div className="mb-4">
                <LivePlayer
                  platform={activeStream.platform}
                  roomId={activeStream.roomId}
                  rawUrl={activeStream.rawUrl || (activeStream.roomId ? `https://live.bilibili.com/${activeStream.roomId}` : "#")}
                  title={`${detailMatch.team1Name || ""} vs ${detailMatch.team2Name || ""}`}
                />
              </div>
            )}
            {detailLoading ? (
              <p className="py-4 text-center text-xs text-zinc-500">加载中...</p>
            ) : detailGames.length > 0 ? (
              <GameDetailPanel
                games={detailGames}
                team1Name={detailMatch.team1Name}
                team2Name={detailMatch.team2Name}
                team1Id={detailMatch.team1Id}
                team2Id={detailMatch.team2Id}
              />
            ) : (
              <p className="py-4 text-center text-xs text-zinc-500">暂无小局数据</p>
            )}

            <div className="mt-4 border-t border-zinc-800 pt-4">
              <MatchVideos matchId={detailMatch.id} canManage={!!currentUser} />
            </div>
          </div>
        </div>
      )}
{submitMatch && (
        <GameRecordWizard
          mode="submission"
          tournamentId={Number(id)}
          matchId={submitMatch.id}
          team1Id={submitMatch.team1Id}
          team2Id={submitMatch.team2Id}
          team1Name={submitMatch.team1Name || "队伍1"}
          team2Name={submitMatch.team2Name || "队伍2"}
          defaultBoType={submitMatch.gamesPerMatch}
          onClose={() => setSubmitMatch(null)}
          onComplete={(m) => { setMsg(m); setSubmitMatch(null); }}
          onSubmitPayload={async (payload) => {
            await resultSubmissionApi.create({ matchId: submitMatch.id, ...payload });
          }}
        />
      )}

{editSubmission && (
        <GameRecordWizard
          mode="submission"
          tournamentId={editSubmission.detail.tournamentId}
          matchId={editSubmission.detail.matchId}
          team1Id={editSubmission.detail.team1Id || 0}
          team2Id={editSubmission.detail.team2Id || 0}
          team1Name={editSubmission.detail.team1Name || "队伍1"}
          team2Name={editSubmission.detail.team2Name || "队伍2"}
          initialPayload={editSubmission.detail.payload}
          onClose={() => setEditSubmission(null)}
          onComplete={(m) => { setMsg(m); setEditSubmission(null); }}
          onSubmitPayload={async (payload) => {
            await resultSubmissionApi.update(editSubmission.id, { matchId: editSubmission.detail.matchId, ...payload });
          }}
        />
      )}

{submitChoice && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 max-md:items-end">
          <div className="w-full max-w-md rounded-xl border border-zinc-800 bg-zinc-900 p-6 max-md:p-4 safe-bottom max-md:max-h-[92dvh] max-md:overflow-y-auto max-md:rounded-b-none max-md:rounded-t-2xl">
            <h3 className="mb-3 text-sm font-semibold">已有待审核申报</h3>
            <p className="mb-4 text-xs text-zinc-400">
              你已为 {submitChoice.match.team1Name} vs {submitChoice.match.team2Name} 提交过申报
              （比分 {submitChoice.submission.team1Wins} : {submitChoice.submission.team2Wins}，提交于 {new Date(submitChoice.submission.createdAt).toLocaleString("zh-CN")}），当前审核中。
            </p>
            <div className="flex gap-3">
              <button onClick={() => setSubmitChoice(null)}
                className="flex-1 rounded-lg border border-zinc-700 py-2 text-sm text-zinc-400 hover:border-zinc-500">取消</button>
              <button onClick={async () => {
                try {
                  const res = await resultSubmissionApi.detail(submitChoice.submission.id);
                  setSubmitChoice(null);
                  setEditSubmission({ id: submitChoice.submission.id, detail: res.data.data });
                } catch (err: any) { setMsg(err.response?.data?.message || "加载失败"); }
              }}
                className="flex-1 rounded-lg bg-blue-600 py-2 text-sm font-semibold hover:bg-blue-700">修改申报</button>
              <button onClick={async () => {
                try {
                  await resultSubmissionApi.cancel(submitChoice.submission.id);
                  setSubmitChoice(null);
                  openSubmitWizard(submitChoice.match);
                } catch (err: any) { setMsg(err.response?.data?.message || "操作失败"); }
              }}
                className="flex-1 rounded-lg bg-orange-600 py-2 text-sm font-semibold hover:bg-orange-700">撤销并重新申报</button>
            </div>
          </div>
        </div>
      )}

{showTeamPicker && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 max-md:items-end">
          <div className="w-full max-w-sm rounded-2xl border border-zinc-800 bg-zinc-900 p-6 shadow-2xl max-md:p-4 safe-bottom max-md:max-h-[92dvh] max-md:overflow-y-auto max-md:rounded-b-none max-md:rounded-t-2xl">
            <div className="flex items-center justify-between mb-5">
              <h3 className="text-lg font-bold">选择战队</h3>
              <button onClick={() => setShowTeamPicker(false)} className="text-zinc-500 hover:text-white text-xl transition">&times;</button>
            </div>
            <div className="space-y-3">
              {captainTeams.length === 0 ? (
                <p className="text-sm text-zinc-500 text-center py-4">暂无可用战队</p>
              ) : (
                captainTeams.map((team: any) => (
                  <button key={team.id} onClick={() => handleRegister(team.id)}
                    className="w-full rounded-xl border border-zinc-700 bg-zinc-800 p-4 text-left transition hover:border-red-500 hover:bg-zinc-700 group">
                    <p className="font-medium group-hover:text-red-400 transition">{team.name}</p>
                    <p className="text-xs text-zinc-500">队员 {team.memberCount} 人</p>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
