// src/admin/components/MockupRow.js
import React, { useMemo } from "react";
import { formatDate as formatDateUtil } from "../../utility/dateFormat";
import { Checkbox } from "../../components/ui/checkbox";
import { encodePriceToZCode } from "../../utility/zCode";

const formatDate = (dt) => formatDateUtil(dt) || "";

export default function MockupRow({ row, onToggle, canEdit }) {
  const {
    productid,
    fabric,
    category,
    purchaseprice,
    redo,
    base_mockup,
    file_mockup,
    mockup,
    video,
    ig_post,
    ig_reel,
    whatsapp,
    ig_post_date,
    whatsapp_post_date,
  } = row;

  const zCode = useMemo(
    () => encodePriceToZCode(purchaseprice),
    [purchaseprice]
  );

  const ToggleCell = ({ field, label, checked }) => (
    <td className="phone-half text-center">
      {/* On a phone the whole line is the tap target, named because the headings are hidden. */}
      <label className="phone:flex phone:min-h-11 phone:items-center phone:gap-2">
        <Checkbox
          aria-label={`${label} ${productid}`}
          checked={!!checked}
          onCheckedChange={(v) => onToggle(productid, field, !!v)}
          disabled={!canEdit}
        />
        <span className="hidden phone:inline">{label}</span>
      </label>
    </td>
  );

  let bgColor = "bg-white";
  if (redo) bgColor = "bg-red-100";
  else if (mockup) bgColor = "bg-green-100";
  else if (file_mockup) bgColor = "bg-green-50";
  else if (base_mockup) bgColor = "bg-yellow-100";

  return (
    <tr className={`${bgColor} phone:border-b phone:border-gray-300`}>
      <td className="phone-title text-center">{productid}</td>
      <td data-label="Purchase Z Code" className="text-center">{zCode}</td>
      <td data-label="Category" className={`text-center ${category ? "" : "phone-hide"}`}>{category || ""}</td>
      <td data-label="Fabric" className={`text-center ${fabric ? "" : "phone-hide"}`}>{fabric || ""}</td>

      <ToggleCell field="redo" label="Redo" checked={redo} />
      <ToggleCell field="base_mockup" label="Base Mockup" checked={base_mockup} />
      <ToggleCell field="file_mockup" label="File Mockup" checked={file_mockup} />
      <ToggleCell field="mockup" label="Mockup" checked={mockup} />
      <ToggleCell field="video" label="Video" checked={video} />
      <ToggleCell field="ig_post" label="IG Post" checked={ig_post} />
      <ToggleCell field="ig_reel" label="IG Reel" checked={ig_reel} />
      <ToggleCell field="whatsapp" label="WhatsApp" checked={whatsapp} />

      <td data-label="Last IG Post" className={`text-center whitespace-nowrap ${ig_post_date ? "" : "phone-hide"}`}>
        {formatDate(ig_post_date)}
      </td>
      <td data-label="Last WhatsApp Post" className={`text-center whitespace-nowrap ${whatsapp_post_date ? "" : "phone-hide"}`}>
        {formatDate(whatsapp_post_date)}
      </td>
    </tr>
  );
}
