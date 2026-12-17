import React, { useEffect, useRef } from "react";
import { Camera, Images, Loader2, Plus, Trash2, X } from "lucide-react";
import { Button } from "../../components/ui/button";
import CustomDropdown from "../../components/CustomDropdown";
import { card as cardBox, errorText, field, mutedText, secondaryButton } from "./ui";

// File inputs are wrapped in labels, so focus shows on the label via focus-within.
const pickerBase =
  "flex min-h-12 flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl px-3 text-base font-semibold focus-within:ring-2 focus-within:ring-storefront-gold focus-within:ring-offset-2";
const cameraPicker = `${pickerBase} bg-storefront-charcoal text-storefront-cream active:bg-storefront-warm`;
const galleryPicker = `${pickerBase} border border-storefront-border bg-white text-storefront-charcoal active:bg-stone-100`;
const iconButton = "flex h-12 w-10 shrink-0 items-center justify-center rounded-xl text-storefront-muted active:bg-stone-100";

/** Object URLs for new photos' thumbnails, revoked when the photo goes or the screen closes. */
export function usePreviews() {
  const urls = useRef(new Map());
  useEffect(() => {
    const map = urls.current;
    return () => {
      map.forEach((url) => URL.revokeObjectURL(url));
      map.clear();
    };
  }, []);
  return {
    of(photo) {
      if (!urls.current.has(photo.id)) urls.current.set(photo.id, URL.createObjectURL(photo.file));
      return urls.current.get(photo.id);
    },
    forget(photoId) {
      const url = urls.current.get(photoId);
      if (url) URL.revokeObjectURL(url);
      urls.current.delete(photoId);
    },
  };
}

/**
 * A photo already in Drive: its preview, a colour picker that moves it to that colour's
 * folder, and delete. `action` is { busy, error } while a move or delete runs or after it failed.
 */
export function DrivePhoto({ photo, label, colourOptions, action, disabled, onMove, onDelete }) {
  return (
    <li data-testid="drive-photo" className="flex items-center gap-2">
      <div className="size-16 shrink-0 overflow-hidden rounded-xl bg-stone-100">
        {photo.thumbnail ? (
          <img src={photo.thumbnail} alt={label} className="size-full object-cover" />
        ) : (
          <span className={`flex size-full items-center justify-center p-1 text-center text-xs ${mutedText}`}>
            No preview yet
          </span>
        )}
      </div>
      {/* A fieldset, because CustomDropdown has no disabled prop of its own. */}
      <fieldset className="min-w-0 flex-1" disabled={disabled || action?.busy}>
        <CustomDropdown
          buttonClassName={`${field} px-2 font-normal shadow-none`}
          ariaLabel={`Colour of ${label}`}
          value={photo.color ?? ""}
          onChange={(value) => value && value !== photo.color && onMove(photo, value)}
          options={colourOptions.map((c) => ({ value: c, label: c }))}
          placeholder="Pick a colour"
        />
        {action?.error && <p className="text-sm text-red-700">{action.error}</p>}
      </fieldset>
      {action?.busy ? (
        <Loader2 className="size-5 shrink-0 animate-spin text-storefront-gold" aria-label="Saving" />
      ) : (
        <button type="button" aria-label={`Delete ${label}`} className={iconButton} disabled={disabled} onClick={() => onDelete(photo)}>
          <Trash2 className="size-5" aria-hidden="true" />
        </button>
      )}
    </li>
  );
}

/** Drive photos saved before colours were asked for: each one needs a colour. */
export function UnsortedPhotos({ photos, colourOptions, actions, disabled, onMove, onDelete }) {
  if (photos.length === 0) return null;
  return (
    <section data-testid="unsorted-photos" className={`space-y-3 border-amber-300 bg-amber-50 p-3 ${cardBox}`}>
      <div>
        <h3 className="text-base font-semibold">Pick a colour for each photo</h3>
        <p className={`text-sm ${mutedText}`}>These photos were saved without a colour.</p>
      </div>
      <ul className="space-y-2">
        {photos.map((photo, i) => (
          <DrivePhoto
            key={photo.fileId}
            photo={photo}
            label={`photo ${i + 1} with no colour`}
            colourOptions={colourOptions}
            action={actions[photo.fileId]}
            disabled={disabled}
            onMove={onMove}
            onDelete={onDelete}
          />
        ))}
      </ul>
    </section>
  );
}

/**
 * One colour: its photos (in Drive and new), then its sizes (stock already there, editable and
 * removable, and new size lines). A colour added on this screen picks its colour first.
 * `on` holds the callbacks; see MobileItemPage.
 */
export default function ColourCard({
  card,
  pendingId = null,
  colourOptions,
  driveColourOptions,
  sizes,
  corrections,
  problem,
  photoActions,
  variantAction,
  previews,
  disabled,
  on,
}) {
  const { color } = card;
  const name = color ?? "new colour";

  if (pendingId) {
    return (
      <fieldset data-testid="colour-card" disabled={disabled} className={`min-w-0 space-y-3 p-3 ${cardBox}`}>
        <p className="text-sm font-medium text-storefront-warm">Which colour?</p>
        <CustomDropdown
          buttonClassName={`${field} font-normal shadow-none`}
          ariaLabel="Colour for the new colour"
          value=""
          onChange={(value) => value && on.pickColour(pendingId, value)}
          options={colourOptions.map((c) => ({ value: c, label: c }))}
          placeholder="Pick a colour"
        />
        <Button
          type="button"
          variant="ghost"
          className="h-12 w-full rounded-xl text-base text-red-700 hover:bg-red-50"
          disabled={disabled}
          onClick={() => on.removePending(pendingId)}
        >
          Cancel
        </Button>
      </fieldset>
    );
  }

  const usedSizes = new Set(card.stock.map((v) => v.size));
  const newSizeOptions = sizes.filter((code) => !usedSizes.has(code)).map((code) => ({ value: code, label: code }));

  return (
    <fieldset data-testid="colour-card" aria-label={color} disabled={disabled} className={`min-w-0 space-y-3 p-3 ${cardBox}`}>
      <h3 data-testid="card-colour" className="text-lg font-semibold">{color}</h3>

      {card.drive.length > 0 && (
        <ul className="space-y-2">
          {card.drive.map((photo, i) => (
            <DrivePhoto
              key={photo.fileId}
              photo={photo}
              label={`${color} photo ${i + 1}`}
              colourOptions={driveColourOptions}
              action={photoActions[photo.fileId]}
              disabled={disabled}
              onMove={on.movePhoto}
              onDelete={on.deletePhoto}
            />
          ))}
        </ul>
      )}
      {card.photos.length > 0 && (
        <>
          <p className={`text-xs ${mutedText}`}>New, saved with the button below</p>
          <ul className="grid grid-cols-4 gap-2">
            {card.photos.map((photo, i) => (
              <li key={photo.id} className="relative aspect-square overflow-hidden rounded-xl bg-stone-100">
                <img src={previews.of(photo)} alt={`New ${color} ${i + 1}`} className="size-full object-cover" />
                <button
                  type="button"
                  aria-label={`Remove new ${color} photo ${i + 1}`}
                  className="absolute right-0 top-0 flex size-11 items-start justify-end p-1"
                  disabled={disabled}
                  onClick={() => on.removePhoto(color, photo.id)}
                >
                  <span className="flex size-6 items-center justify-center rounded-full bg-black/60 text-white">
                    <X className="size-4" aria-hidden="true" />
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {card.drive.length + card.photos.length === 0 && <p className={`text-sm ${mutedText}`}>No photos of {name} yet.</p>}

      <div className="flex gap-2">
        <label className={cameraPicker}>
          <Camera className="size-5" aria-hidden="true" />
          Take photo
          <input
            type="file"
            accept="image/*"
            capture="environment"
            aria-label={`Take photo of ${color}`}
            className="sr-only"
            disabled={disabled}
            onChange={(e) => {
              on.addPhotos(color, e.target.files);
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
            aria-label={`From gallery for ${color}`}
            className="sr-only"
            disabled={disabled}
            onChange={(e) => {
              on.addPhotos(color, e.target.files);
              e.target.value = "";
            }}
          />
        </label>
      </div>

      <div className="space-y-2">
        <p className="text-sm font-medium text-storefront-warm">Sizes and pieces</p>
        {card.stock.map((v) => (
          <div key={v.variantid} data-testid="stock-line" className="flex items-center gap-1.5">
            <p className="min-w-0 flex-1 text-base">{v.size}</p>
            <div className="w-16 shrink-0">
              <input
                type="number"
                inputMode="numeric"
                min="0"
                step="1"
                aria-label={`Pieces of ${color} ${v.size}`}
                className={`${field} px-1 text-center tabular-nums`}
                value={corrections[v.variantid] ?? String(v.stock)}
                disabled={disabled}
                onChange={(e) => on.correct(v.variantid, e.target.value)}
                onWheel={(e) => e.currentTarget.blur()}
              />
            </div>
            <button
              type="button"
              aria-label={`Remove ${color} ${v.size}`}
              className={iconButton}
              disabled={disabled || variantAction?.busy}
              onClick={() => on.removeVariant(v)}
            >
              <X className="size-5" aria-hidden="true" />
            </button>
          </div>
        ))}
        {card.sizes.map((line, i) => (
          <div key={line.id} data-testid="size-line" className="flex items-center gap-1.5">
            <CustomDropdown
              className="min-w-0 flex-1"
              buttonClassName={`${field} px-2 font-normal shadow-none`}
              ariaLabel={`New size ${i + 1} of ${color}`}
              value={line.size}
              onChange={(value) => on.updateSize(color, line.id, { size: value })}
              options={newSizeOptions}
              placeholder="Size"
            />
            <div className="w-16 shrink-0">
              <input
                type="number"
                inputMode="numeric"
                min="1"
                step="1"
                aria-label={`Pieces of new size ${i + 1} of ${color}`}
                className={`${field} px-1 text-center tabular-nums`}
                value={line.quantity}
                disabled={disabled}
                onChange={(e) => on.updateSize(color, line.id, { quantity: e.target.value })}
                onWheel={(e) => e.currentTarget.blur()}
              />
            </div>
            <button
              type="button"
              aria-label={`Remove new size ${i + 1} of ${color}`}
              className={iconButton}
              disabled={disabled}
              onClick={() => on.removeSize(color, line.id)}
            >
              <X className="size-5" aria-hidden="true" />
            </button>
          </div>
        ))}
        {variantAction?.error && <p className="text-sm text-red-700">{variantAction.error}</p>}
        <Button
          type="button"
          variant="outline"
          className={`h-12 w-full text-base ${secondaryButton}`}
          disabled={disabled}
          onClick={() => on.addSize(color)}
        >
          <Plus className="size-5" aria-hidden="true" />
          Add size
        </Button>
      </div>
      {problem && <p className={errorText}>{problem}</p>}
    </fieldset>
  );
}
