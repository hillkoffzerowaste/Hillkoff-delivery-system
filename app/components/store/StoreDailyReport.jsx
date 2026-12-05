"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import { fmt, pct, thaiDateLabel } from "../../../lib/storeFormat.js";
import { TIMELINE_TAGS, hoursOf, jobsOf, transferBacklogSnapshotText, unattributedText } from "../../../lib/storeDailyReport.js";
import StorePackQuality from "./StorePackQuality.jsx";
import { WORK_LOG_LIMITS, validateWorkLog, workLogHours } from "../../../lib/storeWorkLog.js";
import { DUTY_LIMITS, dutyText, validateDuty } from "../../../lib/storeDuty.js";
import StorePlanningPanel from "./StorePlanningPanel.jsx";
import "./StoreDailyReport.css";

const REFRESH_MS = 900_000;
const TAG_CLASS = {
  [TIMELINE_TAGS.booking]: "is-neutral",
  [TIMELINE_TAGS.online]: "is-neutral",
  [TIMELINE_TAGS.transfer]: "is-ok",
  [TIMELINE_TAGS.transferIncomplete]: "is-danger",
  [TIMELINE_TAGS.audit]: "is-info",
  [TIMELINE_TAGS.resolved]: "is-info-soft",
  [TIMELINE_TAGS.orderCheck]: "is-neutral",
  [TIMELINE_TAGS.log]: "is-log"
};

const bangkokToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const bangkokNowHHmm = () => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Bangkok", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date());
// Only people from the store roster can own a work log; names seen only on old documents are shown but not editable.
const canLogFor = (person) => Boolean(person?.uid) && !person.uid.startsWith("name:");

function StatCard({ label, value, note, tone }) {
  return <article className={tone ? `sd-card is-${tone}` : "sd-card"}><span>{label}</span><strong>{value}</strong><small>{note}</small></article>;
}

function TeamView({ data, onPick }) {
  const rows = data.people;
  return <section aria-label="ภาพรวมทั้งทีม" className="sd-section">
    {data.team.people === 0 && !jobsOf(data.team) && !data.team.resolved && !data.unattributed?.orderChecks && <p className="sd-holiday">ไม่มีการบันทึกงานในวันนี้</p>}
    <div className="store-report-kpis sd-kpis">
      <StatCard label="งานรวมทั้งทีม" value={fmt(jobsOf(data.team))} note={`เอกสารที่บันทึก · ${data.team.people} คน`} />
      <StatCard label="ใบสั่งจอง / ออนไลน์" value={`${fmt(data.team.booking)} / ${fmt(data.team.online)}`} note="ใบ" tone="ok" />
      <StatCard label="ใบโอนสินค้า" value={fmt(data.team.transfer)} note={`ไม่ครบ ${data.team.issues} · แก้ไขแล้ว ${data.team.resolved} · ค้าง ${data.team.openIssues}`} tone="problem" />
      <StatCard label="Internal Audit" value={fmt(data.team.auditItems)} note={`รายการ · ${data.team.auditDocs} เอกสาร · ตรง ${pct(data.team.auditItems - data.team.mismatch, data.team.auditItems)}`} tone="info" />
    </div>
    <div className="store-report-table-wrap sd-table-wrap">
      <table className="sd-table sd-table-team" aria-label="สรุปรายบุคคลประจำวัน">
        <thead><tr><th scope="col">ชื่อสโตร์</th><th scope="col">ตำแหน่ง / หน้าที่วันนี้</th><th scope="col">ช่วงเวลาเอกสาร</th><th scope="col" className="num">ใบสั่งจอง</th><th scope="col" className="num">ออนไลน์</th><th scope="col" className="num">ใบโอน (ไม่ครบ)</th><th scope="col" className="num">แก้ไขปัญหา</th><th scope="col" className="num">Audit (รายการ)</th><th scope="col" className="num">ตรวจออเดอร์*</th><th scope="col" className="num">งานรวม</th><th scope="col" className="num">บันทึกงาน</th><th scope="col">รายคน</th></tr></thead>
        <tbody>{rows.map((p) => <tr key={p.uid}>
          <th scope="row">{p.name}</th>
          <td className={p.duty?.today ? "sd-duty-cell is-today" : "sd-duty-cell"}>{dutyText(p.duty) || "—"}</td>
          <td>{hoursOf(p)}</td>
          <td className="num">{p.booking}</td>
          <td className="num">{p.online}</td>
          <td className="num">{p.transfer} <span className={p.openIssues ? "sd-issue-open" : "sd-issue"}>({p.issues})</span></td>
          <td className="num">{p.resolved}</td>
          <td className="num">{fmt(p.auditItems)}</td>
          <td className="num">{p.orderChecks}</td>
          <td className="num sd-strong">{jobsOf(p)}</td>
          <td className="num">{p.logCount || 0}</td>
          <td><button type="button" className="secondary" onClick={() => onPick(p.uid)}>ดูรายคน</button></td>
        </tr>)}</tbody>
      </table>
    </div>
    <TeamLogs people={rows} />
    {unattributedText(data.unattributed) && <p className="sd-note">{unattributedText(data.unattributed)}</p>}
    <p className="sd-note">* ตรวจออเดอร์นับจากออเดอร์ที่อัปเดตในวันที่เลือก อาจไม่รวมประวัติของออเดอร์ที่ถูกอัปเดตอีกภายหลัง และไม่นับซ้ำในงานรวม</p>
  </section>;
}

function TeamLogs({ people }) {
  const logs = people.flatMap((p) => (p.logs || []).map((log) => ({ ...log, staffName: p.name }))).sort((a, b) => a.start.localeCompare(b.start));
  return <div className="sd-block">
    <h3>บันทึกงานประจำวันของทีม · เวลา พนักงาน งานที่รับผิดชอบ สถานที่ปฏิบัติงาน ผลงาน / ปัญหาที่พบ</h3>
    {logs.length ? <div className="store-report-table-wrap sd-table-wrap">
      <table className="sd-table sd-table-logs" aria-label="บันทึกงานประจำวันของทีม">
        <thead><tr><th scope="col">เวลา</th><th scope="col">พนักงาน</th><th scope="col">งานที่รับผิดชอบ</th><th scope="col">สถานที่ปฏิบัติงาน</th><th scope="col">ผลงาน / ปัญหาที่พบ</th></tr></thead>
        <tbody>{logs.map((log) => <tr key={log.id}><td className="sd-strong">{workLogHours(log)}</td><th scope="row">{log.staffName}</th><td>{log.activity}</td><td>{log.location || "—"}</td><td className="sd-log-detail">{log.detail || "—"}</td></tr>)}</tbody>
      </table>
    </div> : <p className="muted">ยังไม่มีบันทึกงานในวันนี้ เลือกชื่อพนักงานเพื่อเพิ่มบันทึก</p>}
  </div>;
}

const emptyLog = (date, today) => ({ start: date === today ? bangkokNowHHmm() : "", end: "", activity: "", location: "", detail: "" });

function WorkLogPanel({ apiFetch, person, date, today, onChanged }) {
  const [form, setForm] = useState(() => emptyLog(date, today));
  const [editing, setEditing] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const future = date > today;
  const reset = () => { setEditing(null); setForm(emptyLog(date, today)); };
  const send = async (method, body) => {
    if (inFlight.current) return false;
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      const res = await apiFetch("/api/store/work-logs", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || "บันทึกงานไม่สำเร็จ");
      onChanged();
      return true;
    } catch (e) {
      setError(e.message || "บันทึกงานไม่สำเร็จ");
      return false;
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };
  const submit = async (event) => {
    event.preventDefault();
    const checked = validateWorkLog({ ...form, date, staffId: person.uid });
    if (!checked.ok) return setError(checked.error);
    const body = editing ? { ...checked.value, id: editing.id, baseUpdatedAt: editing.updatedAt } : checked.value;
    if (await send(editing ? "PATCH" : "POST", body)) reset();
  };
  const edit = (log) => { setEditing(log); setForm({ start: log.start, end: log.end, activity: log.activity, location: log.location, detail: log.detail }); setError(""); };
  const remove = (log) => { if (window.confirm(`ลบบันทึกงาน “${log.activity}” หรือไม่?`)) void send("DELETE", { id: log.id, baseUpdatedAt: log.updatedAt }); };
  const field = (name) => ({ value: form[name], onChange: (e) => setForm({ ...form, [name]: e.target.value }) });
  return <div className="sd-block">
    <h3>บันทึกงานประจำวัน · {person.name}</h3>
    <p className="muted">ลงงานเพิ่มจากเอกสารในระบบ: งานที่รับผิดชอบ สถานที่ปฏิบัติงาน เวลา และผลงาน / ปัญหาที่พบ · ข้อมูลนี้รวมในรายงานทีม ข้อความ LINE และแดชบอร์ด</p>
    {error && <p role="alert" className="sd-error">{error}</p>}
    {future ? <p className="sd-holiday">ยังไม่ถึงวันนี้ · งานล่วงหน้าให้ใส่ในปฏิทินส่วนตัวด้านล่าง</p> : <form className="sd-log-form" onSubmit={submit}>
      <label>เวลาเริ่ม<input type="time" required {...field("start")} /></label>
      <label>เวลาสิ้นสุด<input type="time" {...field("end")} /></label>
      <label className="sd-log-wide">งานที่รับผิดชอบ<input required maxLength={WORK_LOG_LIMITS.activity} placeholder="เช่น จัดเรียงสินค้าเข้าชั้น" {...field("activity")} /></label>
      <label className="sd-log-wide">สถานที่ปฏิบัติงาน<input maxLength={WORK_LOG_LIMITS.location} placeholder="เช่น คลัง WH ชั้น 2" {...field("location")} /></label>
      <label className="sd-log-full">ผลงาน / ปัญหาที่พบ<textarea maxLength={WORK_LOG_LIMITS.detail} placeholder="ผลลัพธ์ของงาน หรือปัญหาที่พบ" {...field("detail")} /></label>
      <div className="sd-log-actions"><button type="submit" className="primary" disabled={busy}>{busy ? "กำลังบันทึก" : editing ? "บันทึกการแก้ไข" : "เพิ่มบันทึกงาน"}</button>{editing && <button type="button" className="secondary" disabled={busy} onClick={reset}>ยกเลิก</button>}</div>
    </form>}
    {person.logs?.length ? <ul className="sd-log-list">{person.logs.map((log) => <li key={log.id}>
      <div><b>{workLogHours(log)} · {log.activity}</b>{log.location && <span> @ {log.location}</span>}{log.detail && <p>{log.detail}</p>}</div>
      <div className="sd-log-actions"><button type="button" className="secondary" disabled={busy} onClick={() => edit(log)}>แก้ไข</button><button type="button" className="secondary danger" disabled={busy} onClick={() => remove(log)}>ลบ</button></div>
    </li>)}</ul> : <p className="muted">ยังไม่มีบันทึกงานในวันนี้</p>}
  </div>;
}

function DutyPanel({ apiFetch, person, date, dateLabel, onChanged }) {
  const duty = person.duty || { position: "", area: "", today: false, standing: { position: "", area: "" } };
  const [day, setDay] = useState(() => ({ position: duty.today ? duty.position : duty.standing.position, area: duty.today ? duty.area : duty.standing.area }));
  const [standing, setStanding] = useState(() => ({ ...duty.standing }));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const send = async (method, body) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      const res = await apiFetch("/api/store/duties", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ staffId: person.uid, ...body }) });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || "บันทึกหน้าที่ไม่สำเร็จ");
      onChanged();
    } catch (e) {
      setError(e.message || "บันทึกหน้าที่ไม่สำเร็จ");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };
  const check = (value) => { const result = validateDuty({ ...value, staffId: person.uid }); if (!result.ok) setError(result.error); return result.ok; };
  const saveDay = (event) => { event.preventDefault(); if (check({ ...day, scope: "day", date })) void send("PUT", { ...day, scope: "day", date }); };
  const saveStanding = (event) => { event.preventDefault(); if (check({ ...standing, scope: "default" })) void send("PUT", { ...standing, scope: "default" }); };
  return <div className="sd-block">
    <h3>ตำแหน่งและหน้าที่ · {person.name}</h3>
    <p className={dutyText(duty) ? "sd-duty-now" : "muted"}>{dutyText(duty) ? `${duty.today ? `หน้าที่วันนี้ (${dateLabel})` : "ตำแหน่งประจำ"}: ${dutyText(duty)}` : "ยังไม่ได้กำหนดตำแหน่งหรือหน้าที่ · ใช้กับงานที่ไม่ใช่ใบสั่งจอง ใบขาย หรือใบโอน เช่น หัวหน้าคลังสินค้า"}</p>
    {error && <p role="alert" className="sd-error">{error}</p>}
    <div className="sd-duty-grid">
      <form className="sd-log-form" onSubmit={saveDay} aria-label="หน้าที่วันนี้">
        <b className="sd-log-full">หน้าที่เฉพาะวันที่ {dateLabel}</b>
        <label>ตำแหน่งวันนี้<input maxLength={DUTY_LIMITS.position} placeholder="เช่น หัวหน้าคลังสินค้า" value={day.position} onChange={(e) => setDay({ ...day, position: e.target.value })} /></label>
        <label>รับผิดชอบส่วนไหน<input maxLength={DUTY_LIMITS.area} placeholder="เช่น ตรวจรับสินค้าเข้าคลัง" value={day.area} onChange={(e) => setDay({ ...day, area: e.target.value })} /></label>
        <div className="sd-log-actions"><button type="submit" className="primary" disabled={busy}>บันทึกหน้าที่วันนี้</button>{duty.today && <button type="button" className="secondary" disabled={busy} onClick={() => send("DELETE", { date })}>ใช้ตำแหน่งประจำแทน</button>}</div>
      </form>
      <form className="sd-log-form" onSubmit={saveStanding} aria-label="ตำแหน่งประจำ">
        <b className="sd-log-full">ตำแหน่งประจำ (ใช้ทุกวันที่ไม่ได้กำหนดหน้าที่เฉพาะ)</b>
        <label>ตำแหน่ง<input maxLength={DUTY_LIMITS.position} placeholder="เช่น หัวหน้าคลังสินค้า" value={standing.position} onChange={(e) => setStanding({ ...standing, position: e.target.value })} /></label>
        <label>ส่วนงานที่รับผิดชอบ<input maxLength={DUTY_LIMITS.area} placeholder="เช่น ดูแลคลังสินค้าทั้งหมด" value={standing.area} onChange={(e) => setStanding({ ...standing, area: e.target.value })} /></label>
        <div className="sd-log-actions"><button type="submit" className="secondary" disabled={busy}>บันทึกตำแหน่งประจำ</button></div>
      </form>
    </div>
  </div>;
}

function PersonView({ data, person, dateLabel, today, onPickDate, apiFetch, onLogsChanged, logVersion }) {
  if (!person) return <section aria-label="รายบุคคล" className="sd-section"><p className="sd-holiday">ยังไม่มีพนักงานสโตร์ในระบบ</p></section>;
  const week = data.week.map((day) => ({ day, entry: day.byUid[person.uid] || {} }));
  return <section aria-label="รายบุคคล" className="sd-section">
    <div className="store-report-kpis sd-kpis">
      <StatCard label={`งานรวม · ${person.name}`} value={jobsOf(person)} note={dateLabel} />
      <StatCard label="ช่วงเวลาเอกสารในระบบ" value={hoursOf(person)} note="จากรายการแรก–รายการสุดท้าย ไม่ใช่เวลาเข้างาน" tone="ok" />
      <StatCard label="ใบโอนที่จัด" value={person.transfer} note={`ไม่ครบ ${person.issues} · ค้าง ${person.openIssues} · แก้ไขปัญหา ${person.resolved}`} tone="problem" />
      <StatCard label="Internal Audit" value={fmt(person.auditItems)} note={`รายการ · ${person.auditDocs} เอกสาร · ตรง ${pct(person.auditItems - person.mismatch, person.auditItems)}`} tone="info" />
    </div>
    <TransferDetails rows={person.transferDetails || []} />
    <TransferBacklog backlog={person.transferBacklog} capped={data.openIssuesCapped} generatedAt={data.generatedAt} />
    {canLogFor(person) && <DutyPanel key={`duty:${person.uid}:${data.date}:${dutyText(person.duty)}:${dutyText(person.duty?.standing)}`} apiFetch={apiFetch} person={person} date={data.date} dateLabel={dateLabel} onChanged={onLogsChanged} />}
    <div className="sd-person-grid">
    {canLogFor(person) && <WorkLogPanel key={`${person.uid}:${data.date}`} apiFetch={apiFetch} person={person} date={data.date} today={today} onChanged={onLogsChanged} />}
    <div className="sd-block">
      <h3>ไทม์ไลน์จากประวัติงานและบันทึกงาน · {person.name}</h3>
      {person.timeline.length ? <ol className="sd-timeline">{person.timeline.map(([time, tag, body], index) => <li key={`${time}-${index}`}>
        <span className="sd-time">{time}</span>
        <span className={`sd-tag ${TAG_CLASS[tag] || "is-neutral"}`}>{tag}</span>
        <span className="sd-text">{body}</span>
      </li>)}</ol> : <p className="muted">ไม่มีการบันทึกงานในวันนี้</p>}
    </div>
    </div>
    {canLogFor(person) && <StorePlanningPanel key={person.uid} apiFetch={apiFetch} owner={{ id: person.uid, name: person.name }} date={data.date} onSelectDate={onPickDate} refreshKey={logVersion} />}
    <div className="sd-block">
      <h3>ย้อนหลัง 7 วัน · {person.name}</h3>
      <div className="store-report-table-wrap sd-table-wrap">
        <table className="sd-table sd-table-history" aria-label="ประวัติรายวันของพนักงาน">
          <thead><tr><th scope="col">วันที่</th><th scope="col">ช่วงเวลาเอกสาร</th><th scope="col" className="num">ใบสั่งจอง</th><th scope="col" className="num">ออนไลน์</th><th scope="col" className="num">ใบโอน</th><th scope="col" className="num">Audit (รายการ)</th><th scope="col" className="num">งานรวม</th><th scope="col" className="num">บันทึกงาน</th><th scope="col">ดู</th></tr></thead>
          <tbody>{week.map(({ day, entry }) => {
            const label = thaiDateLabel(day.date);
            const shown = day.date === data.date;
            return <tr key={day.date} className={shown ? "is-selected" : undefined}>
              <th scope="row">{label.replace(/ \d{4}$/, "")}{day.date === today ? " (วันนี้)" : ""}</th>
              <td>{hoursOf(entry)}</td>
              <td className="num">{entry.booking || 0}</td>
              <td className="num">{entry.online || 0}</td>
              <td className="num">{entry.transfer || 0}</td>
              <td className="num">{fmt(entry.auditItems || 0)}</td>
              <td className="num sd-strong">{entry.jobs || 0}</td>
              <td className="num">{entry.logs || 0}</td>
              <td><button type="button" className="secondary" aria-label={`ดูรายงาน ${label}`} onClick={() => onPickDate(day.date)}>ดูวันนี้</button></td>
            </tr>;
          })}</tbody>
        </table>
      </div>
    </div>
  </section>;
}


export function TransferDetails({ rows }) {
  return <section className="sd-block" aria-label="ใบโอนสินค้าในรายงาน">
    <h3>ใบโอนสินค้าในวันที่เลือก</h3>
    {rows.length ? <div className="store-report-table-wrap sd-table-wrap">
      <table className="sd-table" aria-label="ผู้จัดและผู้แก้ไขใบโอนสินค้า">
        <thead><tr>
          <th scope="col">เลขใบโอน</th><th scope="col">สาขาต้นทาง → ปลายทาง</th>
          <th scope="col">ผู้จัดสินค้า</th><th scope="col">ผู้แก้ไข</th><th scope="col">สถานะและรายละเอียด</th>
        </tr></thead>
        <tbody>{rows.map((row) => <tr key={row.id}>
          <th scope="row">{row.transferNumber || "—"}</th>
          <td>{row.fromBranch || "—"} → {row.toBranch || "—"}</td>
          <td>{row.preparerName || "ไม่ระบุ"}</td>
          <td>{row.resolverName || "—"}</td>
          <td>
            {row.receipt === "incomplete"
              ? <strong className={row.issueState === "resolved" ? undefined : "sd-issue-open"}>สินค้าไม่ครบ · {row.issueState === "resolved" ? "แก้ไขแล้ว" : "รอแก้ไข"}</strong>
              : <strong>สินค้าครบ</strong>}
            {row.note && <div>{row.note}</div>}
            {row.resolutionText && <div>{row.resolutionText}</div>}
          </td>
        </tr>)}</tbody>
      </table>
    </div> : <p className="muted">ไม่มีใบโอนที่จัดหรือแก้ไขในวันที่เลือก</p>}
  </section>;
}

export function TransferBacklog({ backlog = { total: 0, rows: [] }, capped, generatedAt }) {
  const { total, rows } = backlog;
  return <section className="sd-block" aria-label="ใบโอนค้างจากวันก่อน">
    <h3>ใบโอนค้างจากวันก่อน · {fmt(total)} ใบที่พบ</h3>
    <p className="muted">ใบโอนก่อนวันที่เลือกที่ยังรอแก้ไข · {transferBacklogSnapshotText(generatedAt)}</p>
    {capped && <p className="sd-note" role="status">ข้อมูลใบโอนค้างอาจไม่ครบ เนื่องจากเกินขีดจำกัดการอ่าน</p>}
    {rows.length < total && <p className="sd-note">แสดง {fmt(rows.length)} จาก {fmt(total)} ใบที่พบ</p>}
    {rows.length > 0 && <ul className="sd-log-list">{rows.map((row) => <li key={row.id}>
      <div>
        <b>{row.transferNumber || "ไม่ระบุเลขใบโอน"} · {thaiDateLabel(row.serviceDate)}</b>
        <p>{row.fromBranch || "—"} → {row.toBranch || "—"} · ผู้จัด {row.preparerName || "ไม่ระบุ"}</p>
        {row.note && <p>{row.note}</p>}
      </div>
    </li>)}</ul>}
  </section>;
}

export default function StoreDailyReport({ apiFetch, showHeading = true }) {
  const [today] = useState(bangkokToday);
  const [date, setDate] = useState(today);
  const [personUid, setPersonUid] = useState("");
  const [cache, setCache] = useState({});
  const [errors, setErrors] = useState({});
  const [pendingDate, setPendingDate] = useState("");
  const [logVersion, setLogVersion] = useState(0);
  const pending = useRef(new Set());

  const data = cache[date];
  const error = errors[date];
  const busy = pendingDate === date;
  const people = data?.people || [];
  const person = people.find((row) => row.uid === personUid);

  const load = useCallback(async (fresh = false) => {
    if (pending.current.has(date)) return;
    pending.current.add(date);
    setPendingDate(date);
    try {
      const query = new URLSearchParams({ date });
      if (fresh) query.set("fresh", "1");
      const response = await apiFetch("/api/store/daily-report?" + query);
      const json = await response.json();
      if (!response.ok || !json.ok) throw new Error(json.error || "โหลดรายงานไม่สำเร็จ");
      setCache((current) => ({ ...current, [date]: json.data }));
      setErrors((current) => ({ ...current, [date]: "" }));
    } catch (loadError) {
      setErrors((current) => ({ ...current, [date]: loadError.message || "โหลดรายงานไม่สำเร็จ" }));
    } finally {
      pending.current.delete(date);
      setPendingDate((current) => current === date ? "" : current);
    }
  }, [apiFetch, date]);

  useEffect(() => {
    if (data || error) return undefined;
    const initial = setTimeout(() => void load(), 0);
    return () => clearTimeout(initial);
  }, [data, error, load]);

  useEffect(() => {
    if (date !== today) return undefined;
    const interval = setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, REFRESH_MS);
    return () => clearInterval(interval);
  }, [date, today, load]);

  function refreshWork() {
    setLogVersion((version) => version + 1);
    void load(true);
  }

  return <div className="sd-workspace">
    <header className="store-report-header sd-header">
      <div>
        {showHeading && <h2>รายงานประจำวันสโตร์</h2>}
        <div className="sd-line-commands" aria-label="คำสั่ง LINE สำหรับรายงานประจำวัน">
          <span>ทั้งทีม <code>/รายงานประจำวัน</code></span>
          <span>รายคน <code>/{person?.name || "ชื่อพนักงาน"}</code></span>
        </div>
      </div>
      <div className="sd-tools">
        <label>วันที่<input type="date" max={today} value={date} onChange={(event) => {
          if (event.target.value && event.target.value <= today) setDate(event.target.value);
        }} /></label>
        <label>พนักงาน<select value={person?.uid || ""} disabled={!data} onChange={(event) => setPersonUid(event.target.value)}>
          <option value="">ทั้งทีม</option>
          {people.map((row) => <option key={row.uid} value={row.uid}>{row.name}</option>)}
        </select></label>
        <button type="button" className="secondary" onClick={() => load(true)} disabled={busy}><RefreshCw size={16} /> รีเฟรช</button>
      </div>
    </header>
    {error && <p className="sd-error" role="alert">{error}</p>}
    {!data && !error && <p className="muted" role="status">กำลังโหลดรายงาน...</p>}
    {data?.ordersCapped && <p className="sd-error" role="status">ข้อมูลตรวจออเดอร์เกินขีดจำกัด จึงไม่แสดงรายการตรวจออเดอร์</p>}
    {data && !person && <>
      <TeamView data={data} onPick={setPersonUid} />
      <TransferDetails rows={data.transferDetails || []} />
      <TransferBacklog backlog={data.transferBacklog} capped={data.openIssuesCapped} generatedAt={data.generatedAt} />
      <StorePackQuality quality={data.packQuality} daily />
    </>}
    {data && person && <PersonView data={data} person={person} dateLabel={thaiDateLabel(date)} today={today} onPickDate={setDate} apiFetch={apiFetch} onLogsChanged={refreshWork} logVersion={logVersion} />}
  </div>;
}
