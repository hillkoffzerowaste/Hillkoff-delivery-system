"use client";

import { useState } from "react";
import StoreCasesPanel from "./StoreCasesPanel.jsx";

// "สินค้าขาดตามใบโอน": the transfer-sourced slice of the case register, under the transfer module.
// Loads on the first open (not on every visit) and then stays mounted, so collapsing keeps an in-progress case edit.
export default function StoreTransferShortage({ apiFetch, settings, pickingBranchCode, refreshVersion }) {
  const [opened, setOpened] = useState(false);
  return <details className="sc-transfer-shortage" onToggle={(event) => { if (event.currentTarget.open) setOpened(true); }}>
    <summary>สินค้าขาดตามใบโอน</summary>
    {opened && <StoreCasesPanel showHeading={false} apiFetch={apiFetch} settings={settings} sourceTypes={["transfer"]} pickingBranchCode={pickingBranchCode} refreshVersion={refreshVersion} title="สินค้าขาดตามใบโอน" />}
  </details>;
}
