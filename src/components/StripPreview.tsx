import React from 'react';
import {QrCode} from 'lucide-react';
import type {
  FilterPresetId,
  FrameTemplateId,
  StripLayout,
  TemplateDetails,
} from '../types';
import {createDefaultTemplateDetails, formatReceiptDate} from '../lib/config';
import {getFilterPreset, getFrameTemplate, getRequiredShotCount} from '../lib/presets';

interface StripPreviewProps {
  layout: StripLayout;
  frameId: FrameTemplateId;
  filterId: FilterPresetId;
  images: Array<string | null>;
  storeName: string;
  footerText?: string;
  headerText?: string;
  templateDetails?: TemplateDetails;
  thermalPreview?: boolean;
  onSlotClick?: (slotIndex: number) => void;
  activeSlotIndex?: number | null;
  className?: string;
  compact?: boolean;
}

export const StripPreview: React.FC<StripPreviewProps> = ({
  layout,
  frameId,
  filterId,
  images,
  storeName,
  footerText,
  headerText,
  templateDetails,
  thermalPreview = false,
  onSlotClick,
  activeSlotIndex = null,
  className = '',
  compact = false,
}) => {
  const frame = getFrameTemplate(frameId);
  const filter = getFilterPreset(filterId);
  const details = templateDetails ?? createDefaultTemplateDetails();

  const isBoarding = frame.styleKind === 'boarding-pass';
  const isNewspaper = frame.styleKind === 'newspaper';
  const isWanted = frame.styleKind === 'wanted-poster';

  const isThermalFrame =
    thermalPreview ||
    frame.styleKind === 'receipt' ||
    frame.styleKind === 'contact-sheet' ||
    frame.styleKind === 'portrait-ticket' ||
    isBoarding ||
    isNewspaper ||
    isWanted;

  const bg = thermalPreview ? '#FFFFFF' : frame.bgColor;
  const fg = thermalPreview ? '#000000' : frame.textColor;
  const mutedFg = thermalPreview
    ? '#000000'
    : frame.isDark
      ? 'rgba(246,247,249,0.68)'
      : isThermalFrame
        ? '#222222'
        : '#5F6672';
  const borderCol = thermalPreview ? '#000000' : frame.borderColor;
  const photoFilter = thermalPreview
    ? 'grayscale(1) brightness(1.12) contrast(1.36)'
    : filter.cssFilter;

  const isVertical = layout === '1x4';
  const isSingle = layout === '1x1';
  const slotCount = getRequiredShotCount(layout);
  const dateStr = formatReceiptDate();
  const displayDate = details.travelDate || dateStr.split('  ')[0];

  const barcodeStyle: React.CSSProperties = {
    backgroundImage: `repeating-linear-gradient(90deg, ${fg} 0px, ${fg} 2px, transparent 2px, transparent 4px, ${fg} 4px, ${fg} 5px, transparent 5px, transparent 8px, ${fg} 8px, ${fg} 11px, transparent 11px, transparent 13px)`,
  };

  return (
    <div
      className={`relative overflow-hidden select-none transition-colors duration-200 ${className}`}
      style={{
        backgroundColor: bg,
        color: fg,
        borderColor: borderCol,
        borderWidth: isThermalFrame ? (compact ? 1 : 1.5) : 1,
        borderStyle: 'solid',
        padding: compact
          ? isVertical
            ? '4px 4px 5px'
            : '6px 6px 7px'
          : isSingle
            ? '18px 16px 20px'
            : isVertical
              ? '14px 12px 16px'
              : '16px',
      }}
    >
      {/* HEADER */}
      <div className={`text-center ${compact ? (isVertical ? 'mb-0.5' : 'mb-1') : 'mb-3'}`}>
        {isBoarding ? (
          compact ? (
            <div
              className="font-mono text-[4.5px] font-bold tracking-[0.04em] uppercase border-b pb-[1px] leading-none whitespace-nowrap overflow-hidden"
              style={{borderColor: fg}}
            >
              {(details.fromCode || 'MNL').toUpperCase()}→{(details.toCode || 'SEL').toUpperCase()}
            </div>
          ) : (
            <div className="text-left">
              <div
                className="flex items-center justify-between px-2 py-1 mb-2"
                style={{backgroundColor: fg, color: bg}}
              >
                <span className="font-display text-[10px] font-bold tracking-[0.12em] uppercase">
                  {storeName} AIR
                </span>
                <span className="font-mono text-[8px] tracking-[0.06em] uppercase">
                  Boarding Pass
                </span>
              </div>
              <div className="flex items-center justify-between font-display font-bold leading-none mb-1.5">
                <span className={isSingle ? 'text-2xl' : 'text-xl'}>
                  {(details.fromCode || 'MNL').toUpperCase()}
                </span>
                <span className="font-mono text-[10px] opacity-80">✈ ──────</span>
                <span className={isSingle ? 'text-2xl' : 'text-xl'}>
                  {(details.toCode || 'SEL').toUpperCase()}
                </span>
              </div>
              <div
                className="grid grid-cols-3 gap-1 border-t border-b border-dashed py-1.5 font-mono text-[7px] uppercase"
                style={{borderColor: fg}}
              >
                <div className="min-w-0">
                  <div style={{color: mutedFg}}>Passenger</div>
                  <div className="font-semibold truncate">{details.guestName || 'GUEST'}</div>
                </div>
                <div className="min-w-0 text-center">
                  <div style={{color: mutedFg}}>Flight</div>
                  <div className="font-semibold truncate">{details.flightNo || 'SR-404'}</div>
                </div>
                <div className="min-w-0 text-right">
                  <div style={{color: mutedFg}}>Date</div>
                  <div className="font-semibold truncate">{displayDate}</div>
                </div>
              </div>
            </div>
          )
        ) : isNewspaper ? (
          compact ? (
            <div
              className="font-display text-[4.5px] font-bold tracking-[0.06em] uppercase border-t border-b py-[1px] leading-none whitespace-nowrap overflow-hidden"
              style={{borderColor: fg}}
            >
              DAILY
            </div>
          ) : (
            <div>
              <div
                className="border-t-2 border-b py-0.5 flex items-center justify-between font-mono text-[6.5px] tracking-[0.06em] uppercase"
                style={{borderColor: fg}}
              >
                <span>VOL. 01 · EXTRA</span>
                <span>{displayDate}</span>
              </div>
              <div
                className={`font-display font-bold tracking-[0.06em] uppercase leading-tight mt-1 ${
                  isSingle ? 'text-base' : 'text-sm'
                }`}
              >
                THE DAILY {storeName}
              </div>
              <div
                className="border-t border-b py-1 my-1 font-display font-bold uppercase leading-tight text-balance"
                style={{
                  borderColor: fg,
                  fontSize: isSingle ? '13px' : '10.5px',
                }}
              >
                {details.headline || 'LOCAL ICONS SPOTTED'}
              </div>
            </div>
          )
        ) : isWanted ? (
          compact ? (
            <div
              className="font-display text-[4.5px] font-bold tracking-[0.08em] uppercase py-[1.5px] leading-none whitespace-nowrap overflow-hidden"
              style={{backgroundColor: fg, color: bg}}
            >
              WANTED
            </div>
          ) : (
            <div>
              <div
                className="py-1 font-display font-bold tracking-[0.2em] uppercase leading-none"
                style={{
                  backgroundColor: fg,
                  color: bg,
                  fontSize: isSingle ? '26px' : '21px',
                }}
              >
                WANTED
              </div>
              <div
                className="border-b-2 py-0.5 font-mono text-[7px] font-semibold tracking-[0.12em] uppercase"
                style={{borderColor: fg}}
              >
                Dead or Alive · {storeName}
              </div>
            </div>
          )
        ) : compact ? (
          <div className="flex items-center justify-center py-[1px]">
            <span
              className="block rounded-full"
              style={{
                width: isVertical ? '56%' : '46%',
                height: 2,
                backgroundColor: fg,
                opacity: 0.8,
              }}
            />
          </div>
        ) : (
          <>
            {frame.styleKind === 'portrait-ticket' && (
              <div
                className="mb-2 border-t-2 border-b py-0.5 flex items-center justify-between font-mono text-[8px] tracking-[0.08em] uppercase"
                style={{borderColor: fg}}
              >
                <span>ISSUE 01</span>
                <span>{dateStr.split('  ')[0]}</span>
              </div>
            )}

            <div
              className={`font-display font-bold tracking-[0.12em] uppercase leading-tight truncate ${
                isSingle ? 'text-sm' : 'text-xs'
              }`}
            >
              {storeName}
            </div>

            {(frame.styleKind === 'receipt' || frame.styleKind === 'contact-sheet') && (
              <>
                <div
                  className="font-mono text-[9px] tracking-[0.06em] mt-0.5 truncate"
                  style={{color: mutedFg}}
                >
                  {frame.styleKind === 'contact-sheet'
                    ? 'THERMAL PROOF · 203 DPI'
                    : headerText || 'SELF PHOTO BOOTH'}
                </div>
                <div
                  className={`mt-1.5 ${
                    frame.styleKind === 'contact-sheet'
                      ? 'border-b border-solid'
                      : 'border-b border-dashed'
                  }`}
                  style={{borderColor: fg}}
                />
              </>
            )}

            {frame.styleKind !== 'receipt' &&
              frame.styleKind !== 'contact-sheet' &&
              frame.styleKind !== 'portrait-ticket' &&
              frame.styleKind !== 'side-margin' && (
                <div
                  className="font-mono text-[9px] tracking-[0.05em] mt-0.5"
                  style={{color: mutedFg}}
                >
                  {dateStr}
                </div>
              )}
          </>
        )}
      </div>

      {/* PHOTO GRID */}
      <div className={`flex items-stretch ${compact ? 'gap-1' : 'gap-2'}`}>
        {frame.styleKind === 'side-margin' && (
          <div
            className="relative shrink-0 overflow-hidden"
            style={{width: compact ? 6 : 18}}
          >
            <div className="absolute inset-0 flex items-center justify-center">
              {compact ? (
                <span
                  className="block rounded-full"
                  style={{
                    width: 1.5,
                    height: '72%',
                    backgroundColor: mutedFg,
                    opacity: 0.55,
                  }}
                />
              ) : (
                <span
                  className="font-mono whitespace-nowrap tracking-[0.14em] text-[8px]"
                  style={{
                    writingMode: 'vertical-rl',
                    transform: 'rotate(180deg)',
                    color: mutedFg,
                  }}
                >
                  {dateStr.split('  ')[0]} · {storeName}
                </span>
              )}
            </div>
          </div>
        )}

        <div
          className={`flex-1 min-w-0 grid ${
            isSingle
              ? 'grid-cols-1 gap-0'
              : isVertical
                ? compact
                  ? 'grid-cols-1 gap-[2px]'
                  : 'grid-cols-1 gap-2'
                : compact
                  ? 'grid-cols-2 gap-[3px]'
                  : 'grid-cols-2 gap-2'
          }`}
        >
          {Array.from({length: slotCount}).map((_, slotIdx) => {
            const src = images[slotIdx] ?? null;
            const isTarget = activeSlotIndex === slotIdx;
            const aspectClass = isSingle
              ? 'aspect-[4/4.2]'
              : isVertical
                ? compact
                  ? 'aspect-[4/2.45]'
                  : 'aspect-[4/2.62]'
                : 'aspect-[4/3.05]';
            const radius =
              isThermalFrame || frame.styleKind === 'side-margin'
                ? 0
                : compact
                  ? Math.min(2, frame.photoRadius)
                  : frame.photoRadius;

            const slotContent = (
              <>
                {src ? (
                  <img
                    src={src}
                    alt={`Photo slot ${slotIdx + 1}`}
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover animate-slot-pop"
                    style={{
                      filter:
                        isNewspaper || isWanted
                          ? thermalPreview
                            ? 'grayscale(1) brightness(1.14) contrast(1.38)'
                            : filter.id === 'original'
                              ? 'grayscale(1) brightness(1.06) contrast(1.2)'
                              : photoFilter
                          : photoFilter,
                      imageRendering:
                        thermalPreview || filter.ditherPreview ? 'pixelated' : 'auto',
                    }}
                  />
                ) : (
                  <span
                    className={`font-mono font-medium ${compact ? 'text-[7px]' : 'text-sm'}`}
                    style={{color: mutedFg}}
                  >
                    {slotIdx + 1}
                  </span>
                )}

                {onSlotClick && src && (
                  <span className="absolute top-1.5 left-1.5 bg-[#111317]/80 text-white font-mono text-[10px] leading-none px-1.5 py-1">
                    {slotIdx + 1}
                  </span>
                )}
              </>
            );

            const slotClassName = `relative overflow-hidden w-full ${aspectClass} flex items-center justify-center transition-transform duration-150 ${
              onSlotClick ? 'cursor-pointer active:scale-[0.97]' : ''
            } ${isTarget ? 'ring-2 ring-[#2F5BEA] ring-offset-1' : ''}`;

            const slotStyle: React.CSSProperties = {
              borderRadius: `${radius}px`,
              backgroundColor: thermalPreview
                ? '#EFEFEF'
                : frame.isDark
                  ? '#1F232B'
                  : '#EAECEF',
              border: isThermalFrame
                ? `${isWanted && !compact ? 2 : compact ? 0.75 : 1}px solid ${fg}`
                : undefined,
            };

            return (
              <div key={slotIdx} className="flex flex-col min-w-0">
                {onSlotClick ? (
                  <button
                    type="button"
                    onClick={() => onSlotClick(slotIdx)}
                    className={slotClassName}
                    style={slotStyle}
                  >
                    {slotContent}
                  </button>
                ) : (
                  <div className={slotClassName} style={slotStyle}>
                    {slotContent}
                  </div>
                )}

                {frame.styleKind === 'contact-sheet' && !compact && (
                  <div
                    className="flex items-center justify-between pt-0.5 font-mono text-[7px] tracking-[0.06em]"
                    style={{color: fg}}
                  >
                    <span>0{slotIdx + 1}</span>
                    <span>EXP · {slotIdx + 1}A</span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* FOOTER */}
      <div className={`text-center ${compact ? 'mt-[3px]' : 'mt-3'}`}>
        {compact ? (
          isBoarding || frame.styleKind === 'receipt' || frame.styleKind === 'portrait-ticket' || isWanted ? (
            <div className="mx-auto h-[3px] w-4/5 opacity-90" style={barcodeStyle} aria-hidden="true" />
          ) : frame.styleKind === 'promo' ? (
            <div className="mx-auto w-2.5 h-2.5 border mt-[1px]" style={{borderColor: fg}} />
          ) : (
            <div
              className="mx-auto h-[1.5px] w-2/5 rounded-full opacity-50 mt-[1px]"
              style={{backgroundColor: fg}}
            />
          )
        ) : (
          <>
            {isBoarding && (
              <>
                <div className="my-2 border-t border-dashed" style={{borderColor: fg}} />
                <div className="grid grid-cols-3 gap-1 font-mono text-[7px] uppercase text-left mb-2">
                  <div>
                    <span style={{color: mutedFg}}>Gate </span>
                    <strong>A4</strong>
                  </div>
                  <div className="text-center">
                    <span style={{color: mutedFg}}>Seat </span>
                    <strong>04C</strong>
                  </div>
                  <div className="text-right">
                    <span style={{color: mutedFg}}>Class </span>
                    <strong>VIP</strong>
                  </div>
                </div>
                <div className="mx-auto h-6 w-full opacity-95 mb-1" style={barcodeStyle} aria-hidden="true" />
                <div className="font-mono text-[7px] tracking-[0.14em] mb-1">
                  {details.flightNo || 'SR-404'} · {(details.fromCode || 'MNL').toUpperCase()}-{(details.toCode || 'SEL').toUpperCase()}
                </div>
              </>
            )}

            {isNewspaper && (
              <div className="text-left border-t pt-1.5" style={{borderColor: fg}}>
                <div className="font-sans text-[8.5px] font-semibold leading-snug mb-1">
                  {details.subline || 'Caught smiling inside the Sulit-rato booth'}
                </div>
                <div
                  className="grid grid-cols-2 gap-2 font-mono text-[6.5px] opacity-80 leading-tight border-b pb-1.5 mb-1.5"
                  style={{borderColor: fg}}
                >
                  <div>By {details.guestName || 'Staff Reporter'}</div>
                  <div className="text-right">Printed at {storeName}</div>
                </div>
              </div>
            )}

            {isWanted && (
              <div className="mt-1">
                <div className="font-display text-sm font-bold tracking-[0.12em] uppercase truncate">
                  {details.guestName || 'UNKNOWN LEGEND'}
                </div>
                <div
                  className="font-mono text-[7px] tracking-[0.06em] uppercase mt-0.5 truncate"
                  style={{color: mutedFg}}
                >
                  {details.subline || 'Armed with good vibes'}
                </div>
                <div
                  className="mt-1.5 mb-2 border-t-2 border-b-2 py-1 font-mono text-[10px] font-bold tracking-[0.08em]"
                  style={{borderColor: fg}}
                >
                  REWARD {details.reward || '₱1,000,000'}
                </div>
                <div className="mx-auto h-4 w-3/4 opacity-95 mb-1" style={barcodeStyle} aria-hidden="true" />
              </div>
            )}

            {(frame.styleKind === 'receipt' || frame.styleKind === 'portrait-ticket') && (
              <>
                <div
                  className={`mb-2 ${
                    frame.styleKind === 'portrait-ticket'
                      ? 'border-t-2 border-solid'
                      : 'border-t border-dashed'
                  }`}
                  style={{borderColor: fg}}
                />
                {frame.styleKind === 'portrait-ticket' && (
                  <div
                    className="flex items-center justify-between font-mono text-[8px] tracking-[0.06em] mb-2 uppercase"
                    style={{color: fg}}
                  >
                    <span>SINGLE EDITION</span>
                    <span>{dateStr}</span>
                  </div>
                )}
                <div className="mx-auto h-5 w-3/4 opacity-95 mb-2" style={barcodeStyle} aria-hidden="true" />
              </>
            )}

            {frame.styleKind === 'contact-sheet' && (
              <div
                className="mt-1 mb-2 pt-1.5 border-t flex items-center justify-between font-mono text-[7.5px] tracking-[0.06em]"
                style={{borderColor: fg, color: fg}}
              >
                <span>203 DPI MONO</span>
                <span>{dateStr.split('  ')[0]}</span>
              </div>
            )}

            {(frame.styleKind === 'promo' || thermalPreview) && (
              <div className="flex flex-col items-center justify-center my-2.5">
                <div
                  className="flex items-center justify-center p-1.5 border bg-white text-[#111317]"
                  style={{borderColor: borderCol}}
                >
                  <QrCode className="w-8 h-8" strokeWidth={1.6} />
                </div>
                <span
                  className="font-mono text-[8px] tracking-[0.06em] mt-1 uppercase"
                  style={{color: mutedFg}}
                >
                  Scan Digital Copy
                </span>
              </div>
            )}

            <div
              className="font-mono text-[8.5px] tracking-[0.06em] truncate uppercase"
              style={{color: mutedFg}}
            >
              {footerText || 'THANK YOU FOR VISITING'}
            </div>
          </>
        )}
      </div>
    </div>
  );
};
