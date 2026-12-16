// GET /api/goto -> the places the Go to box (Ctrl K, pass 1 graft 1) can open: pages, crawl sets, their
// sections, their members' States / App overview / Graph, the snapshots outside any set, the targets'
// Priorities and the newest jobs. Navigation only: every entry is a page that already exists, read
// through @/lib/read (listRuns, listJobs); nothing is written and no path leaves the server (ids only,
// URL-encoded). proxy.ts has already checked the Host. Fetched by the box when it first opens.
import { NextResponse } from "next/server";
import { formatTime, plural } from "@/lib/format";
import type { GoToEntry } from "@/lib/goto";
import { KIND_LABEL } from "@/lib/job-messages";
import { isTarget } from "@/lib/priorities";
import { isJobId, listRuns, readApi, type CrawlSetSummary } from "@/lib/read";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

const enc = encodeURIComponent;
const SECTIONS = [
  ["features", "Features"],
  ["flows", "Flows"],
  ["suggestions", "Suggestions"],
  ["quality", "Quality"],
] as const;

export async function GET() {
  const out: GoToEntry[] = [
    { group: "Pages", label: "Inbox", detail: "Needs attention", href: "/" },
    { group: "Pages", label: "Sets", detail: "Every crawl set", href: "/sets" },
    { group: "Pages", label: "Jobs", detail: "Crawl progress and queue", href: "/progress" },
  ];
  let sets: CrawlSetSummary[] = [];
  try {
    const runs = listRuns();
    sets = runs.sets.filter((s): s is CrawlSetSummary => s.readable);
    for (const s of sets) {
      const name = `${s.target} · ${s.role}`;
      const when = formatTime(s.createdAt);
      out.push({ group: "Crawl sets", label: name, detail: `${when} · ${plural(s.viewports.length, "viewport")}${s.running ? " · running" : ""}`, href: `/sets/${enc(s.id)}` });
    }
    for (const s of sets) {
      const name = `${s.target} · ${s.role}`;
      for (const [path, word] of SECTIONS) {
        out.push({ group: "Set sections", label: `${word} · ${name}`, detail: formatTime(s.createdAt), href: `/sets/${enc(s.id)}/${path}` });
      }
    }
    for (const s of sets) {
      for (const v of s.viewports) {
        if (!v.snapshotId || !s.members.some((m) => m.id === v.snapshotId)) continue;
        const who = `${v.name} ${v.width}×${v.height}`;
        const detail = `${s.target} · ${s.role} · ${formatTime(s.createdAt)}`;
        out.push(
          { group: "Members", label: `${who} · States`, detail, href: `/snapshots/${enc(v.snapshotId)}/states` },
          { group: "Members", label: `${who} · App overview`, detail, href: `/snapshots/${enc(v.snapshotId)}/overview` },
          { group: "Members", label: `${who} · Graph`, detail, href: `/graph/${enc(v.snapshotId)}` },
        );
      }
    }
    for (const o of runs.others) {
      out.push({ group: "Members", label: `${o.id} · States`, detail: "outside any crawl set", href: `/snapshots/${enc(o.id)}/states` });
    }
  } catch {
    // The runs root cannot be read: the pages are still offered.
  }
  for (const t of [...new Set(sets.map((s) => s.target))].filter(isTarget).sort()) {
    out.push({ group: "Targets", label: `Priorities · ${t}`, detail: "Target", href: `/targets/${enc(t)}/priorities` });
  }
  try {
    const jobs = readApi()
      .listJobs()
      .filter((j) => isJobId(j.id))
      .sort((a, b) => (b.queuedAt ?? "").localeCompare(a.queuedAt ?? ""))
      .slice(0, 10);
    for (const j of jobs) {
      out.push({ group: "Jobs", label: `${KIND_LABEL[j.kind] ?? j.kind}${j.member ? ` · ${j.member}` : ""} · ${j.state}`, detail: j.id, href: `/jobs/${enc(j.id)}` });
    }
  } catch {
    // An unreadable job file: the Jobs page says so.
  }
  return NextResponse.json({ entries: out }, { headers: NO_STORE });
}
