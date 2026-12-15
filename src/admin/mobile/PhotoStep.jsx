import React, { useEffect, useRef } from "react";
import { Camera, Images, Plus, X } from "lucide-react";
import { Button } from "../../components/ui/button";
import CustomDropdown from "../../components/CustomDropdown";
import { card, field, mutedText, secondaryButton } from "./ui";

let nextId = 0;
const newId = (kind) => `${kind}-${++nextId}`;

export function newPhotoGroup() {
  return { id: newId("group"), color: null, photos: [], sizes: [], existing: [] };
}

/**
 * One card per colour folder already in Drive (photos with no colour first), each holding
 * its photos as `existing` ([{ fileId, thumbnail }]); one empty card when there are none.
 */
export function groupsFromDrivePhotos(drivePhotos) {
  const byColor = new Map();
  for (const { fileId, color, thumbnail } of drivePhotos) {
    const key = color ?? null;
    if (!byColor.has(key)) byColor.set(key, []);
    byColor.get(key).push({ fileId, thumbnail });
  }
  const keys = [...byColor.keys()].sort((a, b) => (a === null ? -1 : b === null ? 1 : 0));
  if (keys.length === 0) return [newPhotoGroup()];
  return keys.map((color) => ({ ...newPhotoGroup(), color, existing: byColor.get(color) }));
}

/** True while nothing has been chosen or typed on the cards. */
export function untouchedGroups(groups) {
  return groups.every((g) => !g.color && g.photos.length === 0 && g.sizes.length === 0 && g.existing.length === 0);
}

/** Colours of groups that have photos (new or already in Drive), each once, in screen order. */
export function photoGroupColors(groups) {
  return [
    ...new Set(groups.filter((g) => g.color && (g.photos.length || g.existing?.length)).map((g) => g.color)),
  ];
}

/** Photos in screen order, each with its group's colour: what gets uploaded. */
export function flattenPhotoGroups(groups) {
  return groups.flatMap((g) => g.photos.map((p) => ({ id: p.id, file: p.file, color: g.color })));
}

// Size lines count only on a card with a colour: a variant needs both. A card set back to
// "No colour" keeps its lines hidden, and they come back if a colour is chosen again.
const sizeLines = (groups) => groups.filter((g) => g.color).flatMap((g) => g.sizes.map((s) => ({ ...s, color: g.color })));

const isWholeAbove0 = (q) => Number.isInteger(Number(q)) && Number(q) > 0;

/** True when a size line is missing its size or has no whole number above 0 to add. */
export function hasIncompleteStock(groups) {
  return sizeLines(groups).some((s) => !s.size || !isWholeAbove0(s.quantity));
}

/**
 * The stock to add: one { color, size, quantity } per colour and size, in screen order.
 * The same colour and size typed twice (on one card or two) is added up.
 */
export function stockEntries(groups) {
  const byKey = new Map();
  for (const { color, size, quantity } of sizeLines(groups)) {
    if (!size || !isWholeAbove0(quantity)) continue;
    const key = `${color}|${size}`;
    const prev = byKey.get(key);
    byKey.set(key, { color, size, quantity: (prev?.quantity ?? 0) + Number(quantity) });
  }
  return [...byKey.values()];
}

// File inputs are wrapped in labels, so focus shows on the label via focus-within.
const pickerBase =
  "flex min-h-12 flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl px-3 text-base font-semibold focus-within:ring-2 focus-within:ring-storefront-gold focus-within:ring-offset-2";
const cameraPicker = `${pickerBase} bg-storefront-charcoal text-storefront-cream active:bg-storefront-warm`;
const galleryPicker = `${pickerBase} border border-storefront-border bg-white text-storefront-charcoal active:bg-stone-100`;

/**
 * Photos grouped by colour. Each group shows its photos down the left with remove, its
 * optional colour beside them, then "Take photo" (camera, one at a time) and "From
 * gallery" (several). A group with
 * a colour can also take sizes with how many pieces of each to add (optional).
 * `groups` is owned by the parent; `onChange` receives the next array. `sizes` are the
 * size codes to offer; `defaultSize` starts each new size line (FREE-SIZE for a saree).
 */
export default function PhotoStep({ groups, onChange, colors = [], sizes = [], defaultSize = "", disabled = false }) {
  // Object URLs for thumbnails, revoked when a photo is removed or the step unmounts.
  const urls = useRef(new Map());
  useEffect(() => {
    const map = urls.current;
    return () => {
      map.forEach((url) => URL.revokeObjectURL(url));
      map.clear();
    };
  }, []);
  const previewOf = (photo) => {
    if (!urls.current.has(photo.id)) urls.current.set(photo.id, URL.createObjectURL(photo.file));
    return urls.current.get(photo.id);
  };

  const updateGroup = (groupId, change) =>
    onChange(groups.map((g) => (g.id === groupId ? { ...g, ...change(g) } : g)));

  const addFiles = (groupId, fileList) => {
    const files = Array.from(fileList ?? []);
    if (files.length === 0) return;
    updateGroup(groupId, (g) => ({ photos: [...g.photos, ...files.map((file) => ({ id: newId("photo"), file }))] }));
  };

  const forgetPreview = (photoId) => {
    const url = urls.current.get(photoId);
    if (url) URL.revokeObjectURL(url);
    urls.current.delete(photoId);
  };

  const removePhoto = (groupId, photoId) => {
    forgetPreview(photoId);
    updateGroup(groupId, (g) => ({ photos: g.photos.filter((p) => p.id !== photoId) }));
  };

  const addSizeLine = (groupId) =>
    updateGroup(groupId, (g) => ({ sizes: [...g.sizes, { id: newId("size"), size: defaultSize, quantity: "1" }] }));

  const updateSizeLine = (groupId, lineId, change) =>
    updateGroup(groupId, (g) => ({ sizes: g.sizes.map((s) => (s.id === lineId ? { ...s, ...change } : s)) }));

  const removeSizeLine = (groupId, lineId) =>
    updateGroup(groupId, (g) => ({ sizes: g.sizes.filter((s) => s.id !== lineId) }));

  const removeGroup = (groupId) => {
    groups.find((g) => g.id === groupId)?.photos.forEach((p) => forgetPreview(p.id));
    onChange(groups.filter((g) => g.id !== groupId));
  };

  return (
    <div className="space-y-4">
      {groups.map((group, index) => {
        const n = index + 1;
        return (
          <fieldset
            key={group.id}
            disabled={disabled}
            data-testid="photo-group"
            className={`space-y-3 p-3 ${card}`}
          >
            {/* Photos down the left, their colour and sizes beside them, so a phone shows at a
                glance which photos go with which colour. */}
            <div className="flex items-start gap-3">
              <div className="w-20 shrink-0 space-y-2">
                {group.existing.length > 0 && (
                  <>
                    <p className={`text-xs ${mutedText}`}>In Drive</p>
                    <ul className="space-y-2">
                      {group.existing.map((photo, i) => (
                        <li
                          key={photo.fileId}
                          data-testid="drive-photo"
                          className="aspect-square overflow-hidden rounded-xl bg-stone-100"
                        >
                          {photo.thumbnail ? (
                            <img
                              src={photo.thumbnail}
                              alt={`${group.color ?? "Item"} in Drive ${i + 1}`}
                              className="size-full object-cover"
                            />
                          ) : (
                            <span className={`flex size-full items-center justify-center p-1 text-center text-xs ${mutedText}`}>
                              No preview yet
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  </>
                )}
                {group.photos.length > 0 ? (
                  <>
                    {group.existing.length > 0 && <p className={`text-xs ${mutedText}`}>New</p>}
                    <ul className="space-y-2">
                      {group.photos.map((photo, i) => (
                        <li key={photo.id} className="relative aspect-square overflow-hidden rounded-xl bg-stone-100">
                          <img src={previewOf(photo)} alt={`${group.color ?? "Item"} ${i + 1}`} className="size-full object-cover" />
                          <button
                            type="button"
                            aria-label={`Remove photo ${i + 1}`}
                            className="absolute right-0 top-0 flex size-11 items-start justify-end p-1"
                            onClick={() => removePhoto(group.id, photo.id)}
                          >
                            <span className="flex size-6 items-center justify-center rounded-full bg-black/60 text-white">
                              <X className="size-4" aria-hidden="true" />
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </>
                ) : (
                  group.existing.length === 0 && (
                    <p
                      className={`flex aspect-square items-center justify-center rounded-xl border border-dashed border-storefront-border p-1 text-center text-xs ${mutedText}`}
                    >
                      No photos yet
                    </p>
                  )
                )}
              </div>

              <div className="min-w-0 flex-1 space-y-3">
                <div className="text-sm font-medium text-storefront-warm">
                  <span aria-hidden="true">Colour {groups.length > 1 ? n : ""}</span>
                  {group.existing.length > 0 ? (
                    // A card from Drive is that colour's folder: its colour is fixed.
                    <p data-testid="drive-colour" className="mt-1 flex min-h-12 items-center break-words text-base font-semibold text-storefront-charcoal">
                      {group.color ?? "No colour"}
                    </p>
                  ) : (
                    /* Searchable: type a few letters instead of scrolling every colour. */
                    <CustomDropdown
                      className="mt-1"
                      buttonClassName={`${field} font-normal shadow-none`}
                      ariaLabel={`Colour for group ${n}`}
                      value={group.color ?? ""}
                      onChange={(value) => updateGroup(group.id, () => ({ color: value || null }))}
                      options={[{ value: "", label: "No colour" }, ...colors.map((c) => ({ value: c, label: c }))]}
                      placeholder="No colour"
                    />
                  )}
                </div>

                {group.color ? (
                  <div className="space-y-2">
                    <p className="text-sm font-medium text-storefront-warm">Sizes and stock (optional)</p>
                    {group.sizes.map((line, i) => (
                      <div key={line.id} data-testid="size-line" className="flex items-center gap-1.5">
                        <CustomDropdown
                          className="min-w-0 flex-1"
                          buttonClassName={`${field} px-2 font-normal shadow-none`}
                          ariaLabel={`Size ${i + 1} for group ${n}`}
                          value={line.size}
                          onChange={(value) => updateSizeLine(group.id, line.id, { size: value })}
                          options={sizes.map((code) => ({ value: code, label: code }))}
                          placeholder="Size"
                        />
                        {/* Width on a wrapper: field's w-full would win over a width added to it. */}
                        <div className="w-12 shrink-0">
                          <input
                            type="number"
                            inputMode="numeric"
                            min="1"
                            step="1"
                            aria-label={`Pieces of size ${i + 1} for group ${n}`}
                            className={`${field} px-1 text-center tabular-nums`}
                            value={line.quantity}
                            onChange={(e) => updateSizeLine(group.id, line.id, { quantity: e.target.value })}
                            onWheel={(e) => e.currentTarget.blur()}
                          />
                        </div>
                        <button
                          type="button"
                          aria-label={`Remove size ${i + 1} for group ${n}`}
                          className="flex h-12 w-10 shrink-0 items-center justify-center rounded-xl text-storefront-muted active:bg-stone-100"
                          onClick={() => removeSizeLine(group.id, line.id)}
                        >
                          <X className="size-5" aria-hidden="true" />
                        </button>
                      </div>
                    ))}
                    <Button
                      type="button"
                      variant="outline"
                      className={`h-12 w-full text-base ${secondaryButton}`}
                      onClick={() => addSizeLine(group.id)}
                    >
                      <Plus className="size-5" aria-hidden="true" />
                      Add size
                    </Button>
                  </div>
                ) : (
                  <p className={`text-sm ${mutedText}`}>Choose a colour to add sizes and stock.</p>
                )}
              </div>
            </div>

            <div className="flex gap-2">
              <label className={cameraPicker}>
                <Camera className="size-5" aria-hidden="true" />
                Take photo
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  aria-label={`Take photo for group ${n}`}
                  className="sr-only"
                  onChange={(e) => {
                    addFiles(group.id, e.target.files);
                    e.target.value = "";
                  }}
                />
              </label>
              <label className={galleryPicker}>
                <Images className="size-5" aria-hidden="true" />
                From gallery
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  aria-label={`From gallery for group ${n}`}
                  className="sr-only"
                  onChange={(e) => {
                    addFiles(group.id, e.target.files);
                    e.target.value = "";
                  }}
                />
              </label>
            </div>

            {groups.length > 1 && group.existing.length === 0 && (
              <Button
                type="button"
                variant="ghost"
                className="h-12 w-full rounded-xl text-base text-red-700 hover:bg-red-50"
                onClick={() => removeGroup(group.id)}
              >
                Remove colour
              </Button>
            )}
          </fieldset>
        );
      })}

      <Button
        type="button"
        variant="outline"
        className={`h-12 w-full text-base ${secondaryButton}`}
        disabled={disabled}
        onClick={() => onChange([...groups, newPhotoGroup()])}
      >
        <Plus className="size-5" aria-hidden="true" />
        Add another colour
      </Button>
    </div>
  );
}
