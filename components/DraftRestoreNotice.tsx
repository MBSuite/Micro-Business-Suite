"use client";

type Props = {
  restored: boolean;
  onReset: () => void;
};

/** แจ้งเตือนเมื่อกู้คืน draft ที่กรอกค้างไว้ พร้อมปุ่มเริ่มใหม่ */
export default function DraftRestoreNotice({ restored, onReset }: Props) {
  if (!restored) return null;
  return (
    <div className="mb-4 flex items-center justify-between gap-3 rounded border border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-800">
      <span>กู้คืนข้อมูลที่กรอกค้างไว้แล้ว (เก็บไว้ 7 วัน)</span>
      <button type="button" onClick={onReset} className="font-bold underline">
        เริ่มใหม่
      </button>
    </div>
  );
}
