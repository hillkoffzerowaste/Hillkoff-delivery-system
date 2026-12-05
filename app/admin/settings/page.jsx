"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { onAuthStateChanged } from "firebase/auth";
import { getAdminSettingsAuth, signInAdminSettings } from "../../../lib/firebaseClient";
import StoreSettingsPanel from "../../components/store/StoreSettingsPanel";

const EMPTY_STAFF = { username: "", name: "", password: "", role: "store" };
const EMPTY_SENDER = { name: "", addressLines: ["", "", ""] };
const SESSION_PATH = "/api/auth/admin-settings";

export default function AdminSettingsPage() {
  const [credentials, setCredentials] = useState({ username: "", password: "" });
  const [session, setSession] = useState(null);
  const [checkingSession, setCheckingSession] = useState(true);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");

  useEffect(() => {
    let mounted = true;
    let unsubscribe;
    try {
      const auth = getAdminSettingsAuth();
      unsubscribe = onAuthStateChanged(auth, async (user) => {
        if (!mounted) return;
        try {
          if (!user) {
            setSession(null);
            return;
          }
          const token = await user.getIdToken();
          const response = await fetch(SESSION_PATH, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
          if (!mounted || auth.currentUser !== user) return;
          if ([401, 403].includes(response.status)) {
            await auth.signOut();
            throw new Error("กรุณาเข้าสู่ระบบผู้ดูแลใหม่");
          }
          if (!response.ok) throw new Error("ตรวจสอบเซสชันผู้ดูแลไม่สำเร็จ");
          setSession(user);
        } catch (error) {
          if (mounted) {
            setSession(null);
            setStatus(error.message);
          }
        } finally {
          if (mounted) setCheckingSession(false);
        }
      });
    } catch {
      setStatus("ระบบเข้าสู่หน้าตั้งค่ายังไม่พร้อมใช้งาน");
      setCheckingSession(false);
    }
    return () => {
      mounted = false;
      unsubscribe?.();
    };
  }, []);

  const login = async (event) => {
    event.preventDefault();
    if (busy) return;
    setStatus("");
    setBusy(true);
    try {
      const response = await fetch(SESSION_PATH, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(credentials)
      });
      const json = await response.json();
      if (!response.ok || !json.customToken) throw new Error(json.error || "เข้าสู่ระบบไม่สำเร็จ");
      await signInAdminSettings(json.customToken);
      setCredentials({ username: "", password: "" });
    } catch (error) {
      setStatus(error.message);
    } finally {
      setBusy(false);
    }
  };

  if (!session) {
    return <main className="login-page">
      <section className="login-panel">
        <div className="brand login-brand">
          <img className="brand-logo" src="/hillkoff-logo.png" alt="Hillkoff" />
          <span>Delivery System</span>
        </div>
        <div className="panel-head"><h1>การตั้งค่าผู้ดูแลระบบ</h1></div>
        <form onSubmit={login} style={{ display: "grid", gap: "var(--sp-4)" }}>
          <input aria-label="ชื่อผู้ดูแลระบบ" placeholder="ชื่อผู้ดูแลระบบ" value={credentials.username} onChange={event => setCredentials(prev => ({ ...prev, username: event.target.value }))} autoComplete="username" required />
          <input aria-label="รหัสผ่าน" placeholder="รหัสผ่าน" value={credentials.password} onChange={event => setCredentials(prev => ({ ...prev, password: event.target.value }))} type="password" autoComplete="current-password" required />
          <button className="primary wide" disabled={checkingSession || busy}>{busy ? "กำลังเข้าสู่ระบบ…" : "เข้าสู่หน้าตั้งค่า"}</button>
        </form>
        {status && <p className="sync-banner" role="status">{status}</p>}
        <Link href="/" className="login-note">กลับไปหน้าเข้าสู่ระบบพนักงาน</Link>
      </section>
    </main>;
  }

  return <AdminSettings session={session} onLogout={async () => {
    try { await getAdminSettingsAuth().signOut(); }
    catch { setStatus("ออกจากระบบไม่สำเร็จ กรุณาลองอีกครั้ง"); }
  }} onSessionExpired={() => {
    setSession(null);
    setStatus("เซสชันหมดอายุ กรุณาเข้าสู่ระบบผู้ดูแลใหม่");
    getAdminSettingsAuth().signOut().catch(() => {});
  }} error={status} />;
}

function AdminSettings({ session, onLogout, onSessionExpired, error }) {
  const [staff, setStaff] = useState([]);
  const [staffForm, setStaffForm] = useState(EMPTY_STAFF);
  const [checkers, setCheckers] = useState(null);
  const [checkerName, setCheckerName] = useState("");
  const [sender, setSender] = useState(EMPTY_SENDER);
  const [senderReady, setSenderReady] = useState(false);
  const [store, setStore] = useState(null);
  const [storePin, setStorePin] = useState("");
  const [backups, setBackups] = useState([]);
  const [backupId, setBackupId] = useState("");
  const [replaceBackup, setReplaceBackup] = useState(false);
  const [restoreText, setRestoreText] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);

  const apiFetch = useCallback(async (url, init) => {
    const token = await session.getIdToken();
    return fetch(url, {
      ...init,
      headers: { ...init?.headers, Authorization: `Bearer ${token}` },
      cache: "no-store"
    });
  }, [session]);

  const request = useCallback(async (url, method = "GET", body) => {
    const response = await apiFetch(url, {
      method,
      ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
    });
    const json = await response.json();
    if (!response.ok || !json.ok) throw Object.assign(new Error(json.error || "ดำเนินการไม่สำเร็จ"), { status: response.status });
    return json;
  }, [apiFetch]);

  const refresh = useCallback(async () => {
    const [accounts, packCheckers, senderSettings, storeSettings] = await Promise.all([
      request("/api/admin/users").then(result => result.data),
      request("/api/preparation/checkers").then(result => result.data),
      request("/api/outstation-labels/settings").then(result => result.data),
      request("/api/store/settings").then(result => result.data)
    ]);
    setStaff(accounts);
    setCheckers(packCheckers.pack);
    setSender({ name: senderSettings.name, addressLines: [0, 1, 2].map(index => senderSettings.addressLines[index] || "") });
    setSenderReady(true);
    setStore(storeSettings);
  }, [request]);

  const refreshBackups = async () => {
    const result = await request("/api/backup/list");
    setBackups(result.backups);
  };

  useEffect(() => {
    refresh().catch(error => setStatus(error.message));
  }, [refresh]);

  const run = async (action, success) => {
    if (busy) return;
    setBusy(true);
    setStatus("");
    try {
      await action();
      setStatus(success);
    } catch (error) {
      if ([401, 403].includes(error.status)) onSessionExpired();
      else setStatus(error.message);
    } finally {
      setBusy(false);
    }
  };

  const saveCheckers = (names) => run(async () => {
    const { data } = await request("/api/preparation/checkers", "PUT", { pack: names });
    setCheckers(data.pack);
    setCheckerName("");
  }, "บันทึกรายชื่อผู้ตรวจแล้ว");

  const restoreConfirmation = replaceBackup ? "YES_REPLACE_FIRESTORE_DATA" : "YES_MERGE_FIRESTORE_DATA";

  return <main className="workspace" style={{ maxWidth: "1200px", margin: "0 auto" }}>
    <header className="topbar">
      <div><h1>การตั้งค่าผู้ดูแลระบบ</h1></div>
      <div className="top-actions">
        <Link href="/" className="secondary">หน้าพนักงาน</Link>
        <button type="button" className="secondary" onClick={onLogout}>ออกจากระบบ</button>
      </div>
    </header>
    {(status || error) && <p className="sync-banner" role="status">{status || error}</p>}
    <div className="settings-grid">
      <section className="panel">
        <div className="panel-head"><h2>บัญชีสโตร์และห้องแพ็ค</h2><button type="button" className="secondary" disabled={busy} onClick={() => run(refresh, "โหลดข้อมูลแล้ว")}>รีเฟรช</button></div>
        <form onSubmit={event => {
          event.preventDefault();
          run(async () => {
            await request("/api/admin/users", "POST", staffForm);
            setStaffForm(EMPTY_STAFF);
            setStaff((await request("/api/admin/users")).data);
          }, "บันทึกบัญชีพนักงานแล้ว");
        }}>
          <div className="form-grid two">
            <input aria-label="ชื่อผู้ใช้" placeholder="ชื่อผู้ใช้ เช่น store01" value={staffForm.username} onChange={event => setStaffForm(prev => ({ ...prev, username: event.target.value }))} required />
            <input aria-label="ชื่อพนักงาน" placeholder="ชื่อพนักงาน" value={staffForm.name} onChange={event => setStaffForm(prev => ({ ...prev, name: event.target.value }))} />
            <input aria-label="รหัสผ่านพนักงาน" placeholder="รหัสผ่านอย่างน้อย 8 ตัว" type="password" value={staffForm.password} onChange={event => setStaffForm(prev => ({ ...prev, password: event.target.value }))} autoComplete="new-password" minLength={8} required />
            <select aria-label="แผนก" value={staffForm.role} onChange={event => setStaffForm(prev => ({ ...prev, role: event.target.value }))}>
              <option value="store">สโตร์</option><option value="pack">ห้องแพ็ค</option>
            </select>
          </div>
          <button className="primary" disabled={busy}>สร้างบัญชี</button>
        </form>
        <div className="scroll-box" style={{ marginTop: "var(--sp-6)" }}>
          {staff.map(account => <div key={account.uid} className="score-row">
            <div><b>{account.name || account.username}</b> <span>{account.role === "store" ? "สโตร์" : "ห้องแพ็ค"}</span></div>
            <button type="button" className="secondary" disabled={busy} onClick={() => run(async () => {
              await request("/api/admin/users", "PATCH", { uid: account.uid, active: account.active === false });
              setStaff((await request("/api/admin/users")).data);
            }, "อัปเดตสถานะบัญชีแล้ว")}>{account.active === false ? "เปิดใช้งาน" : "ปิดใช้งาน"}</button>
          </div>)}
        </div>
      </section>
      <section className="panel">
        <div className="panel-head"><h2>สำรองและกู้คืนข้อมูล</h2></div>
        <div className="top-actions">
          <button type="button" className="secondary" disabled={busy} onClick={() => run(refreshBackups, "โหลดรายการสำรองแล้ว")}>โหลดรายการสำรอง</button>
          <button type="button" className="primary" disabled={busy} onClick={() => run(async () => {
            await request("/api/backup/now", "POST", { reason: "manual" });
            await refreshBackups();
          }, "สำรองข้อมูลแล้ว")}>สำรองข้อมูลตอนนี้</button>
        </div>
        <form onSubmit={event => {
          event.preventDefault();
          if (!backupId || restoreText !== restoreConfirmation) return;
          run(async () => {
            await request("/api/backup/restore", "POST", { backupId, replace: replaceBackup, confirm: restoreText });
            setRestoreText("");
          }, "กู้คืนข้อมูลแล้ว");
        }} style={{ display: "grid", gap: "var(--sp-4)" }}>
          <select aria-label="ไฟล์สำรอง" value={backupId} onChange={event => setBackupId(event.target.value)} required>
            <option value="">เลือกไฟล์สำรอง</option>
            {backups.map(id => <option key={id} value={id}>{id}</option>)}
          </select>
          <label><input type="checkbox" checked={replaceBackup} onChange={event => { setReplaceBackup(event.target.checked); setRestoreText(""); }} /> แทนที่ข้อมูลทั้งหมด</label>
          <label>พิมพ์ <code>{restoreConfirmation}</code> เพื่อยืนยันการกู้คืน
            <input value={restoreText} onChange={event => setRestoreText(event.target.value)} autoComplete="off" required />
          </label>
          <button className="secondary danger" disabled={busy || !backupId || restoreText !== restoreConfirmation}>กู้คืนข้อมูล</button>
        </form>
      </section>
      <section className="panel">
        <div className="panel-head"><h2>รายชื่อผู้ตรวจห้องแพ็ค</h2></div>
        {(checkers || []).map(name => <div className="score-row" key={name}>
          <span>{name}</span>
          <button type="button" className="secondary" disabled={busy} aria-label={`ลบ ${name}`} onClick={() => saveCheckers(checkers.filter(item => item !== name))}>ลบ</button>
        </div>)}
        <form className="form-grid two" onSubmit={event => {
          event.preventDefault();
          if (checkerName.trim()) saveCheckers([...checkers, checkerName.trim()]);
        }}>
          <input aria-label="ชื่อผู้ตรวจ" placeholder="ชื่อผู้ตรวจ" value={checkerName} onChange={event => setCheckerName(event.target.value)} required />
          <button className="secondary" disabled={!checkers || busy}>เพิ่มผู้ตรวจ</button>
        </form>
      </section>
      <section className="panel">
        <div className="panel-head"><h2>ที่อยู่ผู้ส่งใบปะหน้าต่างจังหวัด</h2></div>
        <form onSubmit={event => {
          event.preventDefault();
          run(() => request("/api/outstation-labels/settings", "PUT", { name: sender.name, addressLines: sender.addressLines.filter(line => line.trim()) }), "บันทึกที่อยู่ผู้ส่งแล้ว");
        }} style={{ display: "grid", gap: "var(--sp-4)" }}>
          <input aria-label="ชื่อผู้ส่ง" placeholder="ชื่อผู้ส่ง" required value={sender.name} onChange={event => setSender(prev => ({ ...prev, name: event.target.value }))} />
          {sender.addressLines.map((line, index) => <input key={index} aria-label={`ที่อยู่บรรทัดที่ ${index + 1}`} placeholder={`ที่อยู่บรรทัดที่ ${index + 1}`} value={line} required={index === 0} onChange={event => setSender(prev => ({ ...prev, addressLines: prev.addressLines.map((item, i) => i === index ? event.target.value : item) }))} />)}
          <button className="primary" disabled={!senderReady || busy}>บันทึกที่อยู่</button>
        </form>
      </section>
    </div>
    {store && <div style={{ marginTop: "var(--sp-6)" }}>
      <StoreSettingsPanel apiFetch={apiFetch} settings={store.settings} updatedAt={store.updatedAt} pin={storePin} onPinChange={setStorePin} onSaved={(settings, updatedAt) => setStore({ settings, updatedAt })} />
    </div>}
  </main>;
}
