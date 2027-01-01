import React from 'react';
import {Download, Film, Image as ImageIcon, ArrowLeft} from 'lucide-react';
import type {DownloadViewPayload} from '../lib/qrUpload';

interface DownloadViewProps {
  payload: DownloadViewPayload;
  onBackToBooth: () => void;
}

export const DownloadView: React.FC<DownloadViewProps> = ({
  payload,
  onBackToBooth,
}) => {
  const isExpired =
    payload.expiresAt !== null && Date.now() > payload.expiresAt;

  const expiryLabel = payload.expiresAt
    ? new Date(payload.expiresAt).toLocaleString(undefined, {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : null;

  const triggerDownload = (url: string, filename: string) => {
    if (!url) return;
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.click();
  };

  return (
    <div className="h-full w-full overflow-y-auto bg-[#F6F7F9] text-[#111317] flex flex-col">
      <header className="flex items-center justify-between px-6 h-14 border-b border-[#E2E5EB] bg-white shrink-0">
        <span className="font-display text-base font-bold tracking-[0.14em] uppercase">
          {payload.storeName}
        </span>
        <button
          type="button"
          onClick={onBackToBooth}
          className="inline-flex items-center gap-1.5 min-h-[40px] px-3 text-xs font-medium text-[#5F6672] hover:text-[#111317] cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Back to Booth
        </button>
      </header>

      <main className="flex-1 w-full max-w-3xl mx-auto px-6 py-10">
        <div className="text-center mb-8">
          <p className="font-mono text-xs tracking-[0.08em] uppercase text-[#5F6672]">
            {payload.receiptNumber || 'DIGITAL KEEPSAKE'}
          </p>
          <h1 className="mt-1 font-display text-3xl sm:text-4xl font-bold tracking-tight">
            {isExpired ? 'This link has expired' : 'Save your memories'}
          </h1>
          {expiryLabel && (
            <p className="mt-2 text-sm text-[#5F6672]">
              {isExpired
                ? `Expired on ${expiryLabel}`
                : `Available until ${expiryLabel} (24-hour link)`}
            </p>
          )}
        </div>

        {!isExpired && (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
              {/* Photo Strip Card */}
              <div className="bg-white border border-[#E2E5EB] rounded-2xl p-5 flex flex-col items-center">
                <div className="flex items-center gap-2 text-sm font-semibold mb-4 self-start">
                  <ImageIcon className="w-4 h-4 text-[#5F6672]" />
                  Color Photo Strip
                </div>
                {payload.photoUrl ? (
                  <img
                    src={payload.photoUrl}
                    alt="Color photo strip"
                    referrerPolicy="no-referrer"
                    className="max-h-[340px] w-auto object-contain border border-[#E2E5EB]"
                  />
                ) : (
                  <div className="w-full h-48 flex items-center justify-center bg-[#F6F7F9] text-xs font-mono text-[#5F6672]">
                    No photo link attached
                  </div>
                )}
                <button
                  type="button"
                  disabled={!payload.photoUrl}
                  onClick={() =>
                    triggerDownload(
                      payload.photoUrl,
                      `${payload.storeName.toLowerCase()}-${payload.receiptNumber || 'photo'}.png`,
                    )
                  }
                  className="mt-5 w-full min-h-[50px] rounded-xl bg-[#111317] text-white text-sm font-semibold hover:bg-[#2F5BEA] disabled:opacity-40 inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  Download Photo
                </button>
              </div>

              {/* Live Video Card */}
              <div className="bg-white border border-[#E2E5EB] rounded-2xl p-5 flex flex-col items-center">
                <div className="flex items-center gap-2 text-sm font-semibold mb-4 self-start">
                  <Film className="w-4 h-4 text-[#5F6672]" />
                  3s Live Video Strip
                </div>
                {payload.videoUrl ? (
                  <video
                    src={payload.videoUrl}
                    autoPlay
                    loop
                    muted
                    playsInline
                    controls
                    className="max-h-[340px] w-auto object-contain border border-[#E2E5EB] bg-black"
                  />
                ) : (
                  <div className="w-full h-48 flex items-center justify-center bg-[#F6F7F9] text-xs font-mono text-[#5F6672] text-center px-4">
                    Video link unavailable for this session
                  </div>
                )}
                <button
                  type="button"
                  disabled={!payload.videoUrl}
                  onClick={() =>
                    triggerDownload(
                      payload.videoUrl,
                      `${payload.storeName.toLowerCase()}-${payload.receiptNumber || 'video'}.${payload.videoUrl.includes('.mp4') ? 'mp4' : 'webm'}`,
                    )
                  }
                  className="mt-5 w-full min-h-[50px] rounded-xl bg-[#2F5BEA] text-white text-sm font-semibold hover:bg-[#2449C7] disabled:opacity-40 inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  Download Video
                </button>
              </div>
            </div>
          </>
        )}
      </main>
    </div>
  );
};
