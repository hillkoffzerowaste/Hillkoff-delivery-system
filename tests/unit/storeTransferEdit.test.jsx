import { Children } from "react";
import { describe, expect, it, vi } from "vitest";
import StoreTransferPanel from "../../app/components/store/StoreTransferPanel.jsx";
import { getDefaultStoreSettings } from "../../lib/storeSettings.js";

const hooks = vi.hoisted(() => ({ state: [], index: 0, effects: [] }));

vi.mock("react", async (importOriginal) => ({
  ...await importOriginal(),
  useState: (initial) => {
    const index = hooks.index++;
    if (!(index in hooks.state)) hooks.state[index] = typeof initial === "function" ? initial() : initial;
    return [hooks.state[index], (next) => {
      hooks.state[index] = typeof next === "function" ? next(hooks.state[index]) : next;
    }];
  },
  useMemo: (calculate) => calculate(),
  useRef: (current) => ({ current }),
  useCallback: (callback) => callback,
  useEffect: (effect) => hooks.effects.push(effect)
}));

function findElement(tree, matches) {
  if (!tree?.props) return undefined;
  if (matches(tree)) return tree;
  return Children.toArray(tree.props.children).map((child) => findElement(child, matches)).find(Boolean);
}

describe("StoreTransferPanel edit submission", () => {
  it("saves an existing transfer to the fallback TD branch in All Branches", async () => {
    const settings = getDefaultStoreSettings();
    settings.branches = [{ code: "WH", name: "คลังหลัก", type: "คลังสินค้า", active: true }];
    const item = {
      id: "td-transfer",
      transferNumber: "TR-0418",
      serviceDate: "2026-11-29",
      createdAt: "2026-11-29T05:00:00.000Z",
      fromBranchCode: "WH",
      fromBranchName: "คลังหลัก",
      toBranchCode: "TD",
      toBranchName: "โรงงานทับเดื่อ",
      preparerUid: "preparer",
      preparerName: "ผู้จัด",
      receipt: "complete"
    };
    const apiFetch = vi.fn(async () => new Response(JSON.stringify({ ok: true, data: { items: [item] } })));
    const root = StoreTransferPanel({ settings, apiFetch, profile: { uid: "store-1", name: "สโตร์" } });
    const branch = Children.toArray(root.props.children)[1];
    const branchStateStart = hooks.index;
    const renderBranch = () => {
      hooks.index = branchStateStart;
      return branch.type(branch.props);
    };
    renderBranch();
    hooks.effects.splice(0).forEach((effect) => effect());
    await vi.waitFor(() => {
      expect(findElement(renderBranch(), (node) => node.type === "button" && node.props.children === "แก้ไข")).toBeDefined();
    });
    const panel = renderBranch();
    findElement(panel, (node) => node.type === "button" && node.props.children === "แก้ไข").props.onClick();
    const edit = findElement(renderBranch(), (node) => node.props["aria-label"] === "แก้ไขใบโอน");
    expect(findElement(edit, (node) => node.props.idPrefix === "st-edit").props.branches)
      .toContainEqual(expect.objectContaining({ code: "TD", name: "โรงงานทับเดื่อ" }));
    findElement(edit, (node) => node.props.placeholder === "ระบุเหตุผล").props.onChange({ target: { value: "แก้ไขข้อมูลใบโอน" } });
    const save = findElement(renderBranch(), (node) => node.type === "button" && node.props.children === "บันทึกการเปลี่ยนแปลง");
    await save.props.onClick();

    const put = apiFetch.mock.calls.find(([, init]) => init?.method === "PUT");
    expect(put?.[0]).toBe("/api/store/transfers");
    expect(JSON.parse(put[1].body)).toMatchObject({
      id: item.id,
      fromBranchCode: "WH",
      toBranchCode: "TD",
      transferNumber: item.transferNumber,
      reason: "แก้ไขข้อมูลใบโอน"
    });
  });
});
