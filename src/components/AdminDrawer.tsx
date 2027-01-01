import React, {useRef, useState} from 'react';
import {
  Camera,
  Check,
  Download,
  Printer,
  QrCode,
  RotateCcw,
  Sliders,
  Upload,
  X,
} from 'lucide-react';
import type {BoothConfig, DitherAlgorithm, QrMode} from '../types';
import type {CameraDeviceInfo} from '../hooks/useCameraStream';
import {DEFAULT_CONFIG} from '../lib/config';
import {thermalPrinter} from '../lib/escpos';
import {PWAInstallButton} from './PWAInstallButton';

interface AdminDrawerProps {
  isOpen: boolean;
  config: BoothConfig;
  cameraDevices: CameraDeviceInfo[];
  cameraStatus: 'initializing' | 'ready' | 'unavailable';
  onUpdateConfig: (next: BoothConfig) => void;
  onRefreshCamera: (cameraId?: string) => void;
  onClose: () => void;
}

export const AdminDrawer: React.FC<AdminDrawerProps> = ({
  isOpen,
  config,
  cameraDevices,
  cameraStatus,
  onUpdateConfig,
  onRefreshCamera,
  onClose,
}) => {
  const [unlocked, setUnlocked] = useState(false);
  const [pinEntry, setPinEntry] = useState('');
  const [pinError, setPinError] = useState('');
  const [printerMsg, setPrinterMsg] = useState('');
  const [printerConnected, setPrinterConnected] = useState(thermalPrinter.isConnected());
  const [savedToast, setSavedToast] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  if (!isOpen) return null;

  const handleClose = () => {
    setUnlocked(false);
    setPinEntry('');
    setPinError('');
    setPrinterMsg('');
    onClose();
  };

  const handlePinDigit = (digit: string) => {
    if (pinEntry.length >= 4) return;
    const next = pinEntry + digit;
    setPinEntry(next);
    setPinError('');
    if (next.length === 4) {
      if (next === config.adminPin) {
        setUnlocked(true);
        setPinEntry('');
      } else {
        setPinError('Incorrect PIN');
        window.setTimeout(() => setPinEntry(''), 420);
      }
    }
  };

  const handleConnectPrinter = async () => {
    setPrinterMsg('Requesting USB printer...');
    try {
      const name = await thermalPrinter.connect();
      setPrinterConnected(true);
      setPrinterMsg(`Connected: ${name}`);
    } catch (err) {
      setPrinterConnected(false);
      setPrinterMsg((err as Error)?.message || 'USB connection cancelled.');
    }
  };

  const handleTestPrint = async () => {
    try {
      await thermalPrinter.printTestPage(config.storeName);
      setPrinterMsg(
        thermalPrinter.isConnected()
          ? 'Test receipt sent via WebUSB.'
          : 'Opened system print fallback.',
      );
    } catch (err) {
      setPrinterMsg((err as Error)?.message || 'Print test failed.');
    }
  };

  const handleExportConfig = () => {
    const blob = new Blob([JSON.stringify(config, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'config.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportConfig = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Partial<BoothConfig>;
      onUpdateConfig({...config, ...parsed});
      setSavedToast(true);
      window.setTimeout(() => setSavedToast(false), 1800);
    } catch {
      setPrinterMsg('Invalid config.json file.');
    }
    e.target.value = '';
  };

  const patch = <K extends keyof BoothConfig>(key: K, value: BoothConfig[K]) => {
    onUpdateConfig({...config, [key]: value});
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#111317]/60 backdrop-blur-sm p-4 no-print">
      <div className="w-full max-w-xl max-h-[90vh] flex flex-col bg-white border border-[#E2E5EB] rounded-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#E2E5EB] shrink-0">
          <div>
            <h2 className="font-display text-lg font-semibold text-[#111317]">
              Booth Admin
            </h2>
            <p className="text-xs text-[#5F6672] mt-0.5">
              Hardware, thermal calibration, and store branding
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close Admin"
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg text-[#5F6672] hover:bg-[#F6F7F9] hover:text-[#111317] transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {!unlocked ? (
          <div className="p-8 flex flex-col items-center">
            <p className="text-sm text-[#5F6672] mb-2">Enter 4-digit Admin PIN</p>
            <p className="font-mono text-xs text-[#8A92A0] mb-6">Default: 1234</p>
            <div className="flex items-center gap-3 mb-3">
              {[0, 1, 2, 3].map((i) => (
                <div
                  key={i}
                  className={`w-12 h-14 rounded-lg border flex items-center justify-center font-mono text-xl font-semibold ${
                    pinEntry[i]
                      ? 'border-[#111317] bg-[#F6F7F9] text-[#111317]'
                      : 'border-[#E2E5EB] bg-white text-transparent'
                  }`}
                >
                  {pinEntry[i] ? '•' : '0'}
                </div>
              ))}
            </div>
            <div className="h-5 text-xs font-medium text-[#C93636] mb-4">
              {pinError}
            </div>
            <div className="grid grid-cols-3 gap-2.5 w-full max-w-[264px]">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', '←'].map(
                (key) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      if (key === 'C') {
                        setPinEntry('');
                        setPinError('');
                      } else if (key === '←') {
                        setPinEntry((p) => p.slice(0, -1));
                      } else {
                        handlePinDigit(key);
                      }
                    }}
                    className="h-14 rounded-xl border border-[#E2E5EB] bg-white hover:bg-[#F6F7F9] active:scale-[0.97] text-lg font-display font-semibold text-[#111317] transition cursor-pointer"
                  >
                    {key}
                  </button>
                ),
              )}
            </div>
          </div>
        ) : (
          <div className="overflow-y-auto px-6 py-5 space-y-6">
            {/* Install PWA */}
            <div className="flex flex-wrap items-center justify-between gap-3 pb-5 border-b border-[#E2E5EB]">
              <div>
                <h3 className="text-sm font-semibold text-[#111317]">Kiosk App Install</h3>
                <p className="text-xs text-[#5F6672] mt-0.5">
                  Run fullscreen offline from your Android home screen
                </p>
              </div>
              <PWAInstallButton />
            </div>

            {/* Camera */}
            <section className="space-y-3 pb-5 border-b border-[#E2E5EB]">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#111317]">
                <Camera className="w-4 h-4 text-[#5F6672]" />
                Camera Input
                <span className="ml-auto font-mono text-xs font-normal text-[#5F6672]">
                  {cameraStatus === 'ready' ? 'Active' : cameraStatus === 'initializing' ? 'Connecting' : 'No camera'}
                </span>
              </div>
              <div className="flex gap-2">
                <select
                  value={config.selectedCameraId}
                  onChange={(e) => {
                    patch('selectedCameraId', e.target.value);
                    onRefreshCamera(e.target.value);
                  }}
                  className="flex-1 min-h-[44px] px-3 rounded-lg border border-[#E2E5EB] bg-white text-sm text-[#111317]"
                >
                  <option value="">Auto-detect default camera</option>
                  {cameraDevices.map((d) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => onRefreshCamera(config.selectedCameraId)}
                  className="min-h-[44px] px-4 rounded-lg border border-[#E2E5EB] bg-white hover:bg-[#F6F7F9] text-sm font-medium text-[#111317] whitespace-nowrap cursor-pointer"
                >
                  Reconnect
                </button>
              </div>
              <div className="grid grid-cols-2 gap-3 pt-1">
                <label className="flex items-center justify-between px-3 min-h-[44px] rounded-lg border border-[#E2E5EB] text-sm cursor-pointer">
                  <span>Mirror preview</span>
                  <input
                    type="checkbox"
                    checked={config.mirrorCamera}
                    onChange={(e) => patch('mirrorCamera', e.target.checked)}
                    className="w-4 h-4 accent-[#2F5BEA]"
                  />
                </label>
                <label className="flex items-center justify-between px-3 min-h-[44px] rounded-lg border border-[#E2E5EB] text-sm cursor-pointer">
                  <span>Shutter sound</span>
                  <input
                    type="checkbox"
                    checked={config.soundEnabled}
                    onChange={(e) => patch('soundEnabled', e.target.checked)}
                    className="w-4 h-4 accent-[#2F5BEA]"
                  />
                </label>
              </div>
            </section>

            {/* Capture Flow */}
            <section className="space-y-3 pb-5 border-b border-[#E2E5EB]">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#111317]">
                <Sliders className="w-4 h-4 text-[#5F6672]" />
                Capture Defaults
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <span className="block text-xs text-[#5F6672] mb-1.5">Countdown</span>
                  <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-[#EEF0F4]">
                    {([3, 5, 7] as const).map((sec) => (
                      <button
                        key={sec}
                        type="button"
                        onClick={() => patch('countdownSeconds', sec)}
                        className={`min-h-[38px] rounded-md text-xs font-mono font-medium cursor-pointer transition-colors ${
                          config.countdownSeconds === sec
                            ? 'bg-white text-[#111317]'
                            : 'text-[#5F6672]'
                        }`}
                      >
                        {sec}s
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <span className="block text-xs text-[#5F6672] mb-1.5">Default Shots</span>
                  <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-[#EEF0F4]">
                    {([6, 8] as const).map((cnt) => (
                      <button
                        key={cnt}
                        type="button"
                        onClick={() => patch('totalShots', cnt)}
                        className={`min-h-[38px] rounded-md text-xs font-mono font-medium cursor-pointer transition-colors ${
                          config.totalShots === cnt
                            ? 'bg-white text-[#111317]'
                            : 'text-[#5F6672]'
                        }`}
                      >
                        {cnt} shots
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </section>

            {/* Thermal Printer */}
            <section className="space-y-3 pb-5 border-b border-[#E2E5EB]">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#111317]">
                <Printer className="w-4 h-4 text-[#5F6672]" />
                80mm Thermal Printer (576px)
                <span className="ml-auto font-mono text-xs font-normal text-[#5F6672]">
                  {printerConnected ? thermalPrinter.getPrinterName() : 'System print fallback'}
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleConnectPrinter}
                  className="min-h-[44px] px-4 rounded-lg bg-[#111317] text-white text-sm font-medium hover:bg-[#232730] transition-colors cursor-pointer"
                >
                  Connect WebUSB Printer
                </button>
                <button
                  type="button"
                  onClick={handleTestPrint}
                  className="min-h-[44px] px-4 rounded-lg border border-[#E2E5EB] bg-white hover:bg-[#F6F7F9] text-sm font-medium text-[#111317] transition-colors cursor-pointer"
                >
                  Print Test Receipt
                </button>
              </div>
              {printerMsg && (
                <p className="text-xs font-mono text-[#5F6672]">{printerMsg}</p>
              )}

              <div className="grid grid-cols-2 gap-4 pt-1">
                <div>
                  <span className="block text-xs text-[#5F6672] mb-1.5">Dither Algorithm</span>
                  <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-[#EEF0F4]">
                    {(['atkinson', 'floyd-steinberg'] as DitherAlgorithm[]).map((algo) => (
                      <button
                        key={algo}
                        type="button"
                        onClick={() => patch('ditherAlgorithm', algo)}
                        className={`min-h-[38px] rounded-md text-xs font-medium cursor-pointer transition-colors ${
                          config.ditherAlgorithm === algo
                            ? 'bg-white text-[#111317]'
                            : 'text-[#5F6672]'
                        }`}
                      >
                        {algo === 'atkinson' ? 'Atkinson' : 'Floyd-St.'}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="space-y-2">
                  <label className="block text-xs text-[#5F6672]">
                    Brightness <span className="font-mono float-right">{config.thermalBrightness > 0 ? `+${config.thermalBrightness}` : config.thermalBrightness}</span>
                    <input
                      type="range"
                      min={-40}
                      max={40}
                      value={config.thermalBrightness}
                      onChange={(e) => patch('thermalBrightness', Number(e.target.value))}
                      className="w-full mt-1 accent-[#2F5BEA]"
                    />
                  </label>
                  <label className="block text-xs text-[#5F6672]">
                    Contrast <span className="font-mono float-right">{config.thermalContrast > 0 ? `+${config.thermalContrast}` : config.thermalContrast}</span>
                    <input
                      type="range"
                      min={-40}
                      max={40}
                      value={config.thermalContrast}
                      onChange={(e) => patch('thermalContrast', Number(e.target.value))}
                      className="w-full mt-1 accent-[#2F5BEA]"
                    />
                  </label>
                </div>
              </div>
            </section>

            {/* QR Download Mode */}
            <section className="space-y-3 pb-5 border-b border-[#E2E5EB]">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#111317]">
                <QrCode className="w-4 h-4 text-[#5F6672]" />
                QR Download Mode
              </div>
              <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-[#EEF0F4]">
                {(
                  [
                    ['static', 'Static Link'],
                    ['imgbb', 'ImgBB 24h'],
                    ['cloudflare', 'R2 Worker'],
                  ] as Array<[QrMode, string]>
                ).map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => patch('qrMode', mode)}
                    className={`min-h-[38px] rounded-md text-xs font-medium cursor-pointer transition-colors ${
                      config.qrMode === mode
                        ? 'bg-white text-[#111317]'
                        : 'text-[#5F6672]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {config.qrMode === 'imgbb' && (
                <label className="block">
                  <span className="text-xs text-[#5F6672]">ImgBB API Key</span>
                  <input
                    type="password"
                    value={config.imgbbApiKey}
                    onChange={(e) => patch('imgbbApiKey', e.target.value)}
                    placeholder="Optional client upload key"
                    className="mt-1 w-full min-h-[44px] px-3 rounded-lg border border-[#E2E5EB] text-sm font-mono"
                  />
                </label>
              )}

              {config.qrMode === 'cloudflare' && (
                <label className="block">
                  <span className="text-xs text-[#5F6672]">Cloudflare Worker Upload URL</span>
                  <input
                    type="url"
                    value={config.cloudflareWorkerUrl}
                    onChange={(e) => patch('cloudflareWorkerUrl', e.target.value)}
                    placeholder="https://your-worker.workers.dev/upload"
                    className="mt-1 w-full min-h-[44px] px-3 rounded-lg border border-[#E2E5EB] text-sm font-mono"
                  />
                </label>
              )}

              <label className="block">
                <span className="text-xs text-[#5F6672]">Static / Offline Fallback QR URL</span>
                <input
                  type="url"
                  value={config.staticQrUrl}
                  onChange={(e) => patch('staticQrUrl', e.target.value)}
                  className="mt-1 w-full min-h-[44px] px-3 rounded-lg border border-[#E2E5EB] text-sm font-mono"
                />
              </label>
            </section>

            {/* Branding */}
            <section className="space-y-3 pb-5 border-b border-[#E2E5EB]">
              <h3 className="text-sm font-semibold text-[#111317]">Store Branding</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block">
                  <span className="text-xs text-[#5F6672]">Store Name</span>
                  <input
                    type="text"
                    value={config.storeName}
                    onChange={(e) => patch('storeName', e.target.value)}
                    className="mt-1 w-full min-h-[44px] px-3 rounded-lg border border-[#E2E5EB] text-sm"
                  />
                </label>
                <label className="block">
                  <span className="text-xs text-[#5F6672]">Admin PIN (4 digits)</span>
                  <input
                    type="text"
                    maxLength={4}
                    inputMode="numeric"
                    value={config.adminPin}
                    onChange={(e) => {
                      const clean = e.target.value.replace(/\D/g, '').slice(0, 4);
                      if (clean.length <= 4) patch('adminPin', clean || '1234');
                    }}
                    className="mt-1 w-full min-h-[44px] px-3 rounded-lg border border-[#E2E5EB] text-sm font-mono"
                  />
                </label>
              </div>
              <label className="block">
                <span className="text-xs text-[#5F6672]">Receipt Header</span>
                <input
                  type="text"
                  value={config.receiptHeader}
                  onChange={(e) => patch('receiptHeader', e.target.value)}
                  className="mt-1 w-full min-h-[44px] px-3 rounded-lg border border-[#E2E5EB] text-sm"
                />
              </label>
              <label className="block">
                <span className="text-xs text-[#5F6672]">Receipt Footer</span>
                <input
                  type="text"
                  value={config.receiptFooter}
                  onChange={(e) => patch('receiptFooter', e.target.value)}
                  className="mt-1 w-full min-h-[44px] px-3 rounded-lg border border-[#E2E5EB] text-sm"
                />
              </label>
            </section>

            {/* Config Backup */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleExportConfig}
                  className="inline-flex items-center gap-1.5 min-h-[42px] px-3.5 rounded-lg border border-[#E2E5EB] bg-white hover:bg-[#F6F7F9] text-xs font-medium cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export config.json
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 min-h-[42px] px-3.5 rounded-lg border border-[#E2E5EB] bg-white hover:bg-[#F6F7F9] text-xs font-medium cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Import config.json
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="application/json"
                  onChange={handleImportConfig}
                  className="hidden"
                />
              </div>
              <button
                type="button"
                onClick={() => onUpdateConfig({...DEFAULT_CONFIG})}
                className="inline-flex items-center gap-1.5 min-h-[42px] px-3.5 rounded-lg text-xs font-medium text-[#5F6672] hover:text-[#111317] cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset Defaults
              </button>
            </div>
            {savedToast && (
              <div className="flex items-center gap-1.5 text-xs font-medium text-[#2F5BEA]">
                <Check className="w-4 h-4" />
                Configuration imported.
              </div>
            )}
          </div>
        )}

        <div className="px-6 py-3.5 border-t border-[#E2E5EB] bg-[#F6F7F9] flex justify-end shrink-0">
          <button
            type="button"
            onClick={handleClose}
            className="min-h-[44px] px-6 rounded-lg bg-[#111317] text-white text-sm font-medium hover:bg-[#232730] cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
