import React, { useEffect, useRef } from "react";
import { Camera, Images, Plus, X } from "lucide-react";
import { Button } from "../../components/ui/button";
import CustomDropdown from "../../components/CustomDropdown";
import { card, field, mutedText, secondaryButton } from "./ui";

let nextId = 0;
const newId = (kind) => `${kind}-${++nextId}`;

export function newPhotoGroup() {
  return { id: newId("group"), color: null, photos: [] };
}

/** Colours chosen for groups that have photos, each once, in screen order. */
export function photoGroupColors(groups) {
  return [...new Set(groups.filter((g) => g.color && g.photos.length).map((g) => g.color))];
}

/** Photos in screen order, each with its group's colour: what gets uploaded. */
export function flattenPhotoGroups(groups) {
  return groups.flatMap((g) => g.photos.map((p) => ({ id: p.id, file: p.file, color: g.color })));
}

// File inputs are wrapped in labels, so focus shows on the label via focus-within.
const pickerBase =
  "flex min-h-12 flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl px-3 text-base font-semibold focus-within:ring-2 focus-within:ring-storefront-gold focus-within:ring-offset-2";
const cameraPicker = `${pickerBase} bg-storefront-charcoal text-storefront-cream active:bg-storefront-warm`;
const galleryPicker = `${pickerBase} border border-storefront-border bg-white text-storefront-charcoal active:bg-stone-100`;

/**
 * Photos grouped by colour. Each group has an optional colour, "Take photo" (camera, one
 * at a time) and "From gallery" (several), and a thumbnail grid with remove.
 * `groups` is owned by the parent; `onChange` receives the next array.
 */
export default function PhotoStep({ groups, onChange, colors = [], disabled = false }) {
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
            <div className="flex items-end gap-2">
              <div className="flex-1 text-sm font-medium text-storefront-warm">
                <span aria-hidden="true">Colour {groups.length > 1 ? n : ""}</span>
                {/* Searchable: type a few letters instead of scrolling every colour. */}
                <CustomDropdown
                  className="mt-1"
                  buttonClassName={`${field} font-normal shadow-none`}
                  ariaLabel={`Colour for group ${n}`}
                  value={group.color ?? ""}
                  onChange={(value) => updateGroup(group.id, () => ({ color: value || null }))}
                  options={[{ value: "", label: "No colour" }, ...colors.map((c) => ({ value: c, label: c }))]}
                  placeholder="No colour"
                />
              </div>
              {groups.length > 1 && (
                <Button
                  type="button"
                  variant="ghost"
                  className="h-12 rounded-xl px-3 text-base text-red-700 hover:bg-red-50"
                  onClick={() => removeGroup(group.id)}
                >
                  Remove colour
                </Button>
              )}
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

            {group.photos.length === 0 ? (
              <p className={`text-sm ${mutedText}`}>No photos yet</p>
            ) : (
              <ul className="grid grid-cols-3 gap-2">
                {group.photos.map((photo, i) => (
                  <li key={photo.id} className="relative aspect-square overflow-hidden rounded-xl bg-stone-100">
                    <img src={previewOf(photo)} alt={`${group.color ?? "Item"} ${i + 1}`} className="size-full object-cover" />
                    <button
                      type="button"
                      aria-label={`Remove photo ${i + 1}`}
                      className="absolute right-0 top-0 flex size-12 items-start justify-end p-1"
                      onClick={() => removePhoto(group.id, photo.id)}
                    >
                      <span className="flex size-7 items-center justify-center rounded-full bg-black/60 text-white">
                        <X className="size-4" aria-hidden="true" />
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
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
