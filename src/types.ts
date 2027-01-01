export type ScreenId =
  | 'IDLE'
  | 'LAYOUT'
  | 'FRAME'
  | 'SHOOT'
  | 'SELECT'
  | 'FILTER'
  | 'PRINT';

export type StripLayout = '1x4' | '2x2' | '1x1';

export type FrameTemplateId =
  | 'minimal-white'
  | 'minimal-black'
  | 'retro-receipt'
  | 'contact-sheet'
  | 'portrait-ticket'
  | 'boarding-pass'
  | 'newspaper'
  | 'wanted-poster'
  | 'side-margin'
  | 'pastel-grid'
  | 'promo-qr';

export type FilterPresetId =
  | 'original'
  | 'soft-glow'
  | 'mono-crisp'
  | 'classic-dither'
  | 'film-warm';

export type DitherAlgorithm = 'atkinson' | 'floyd-steinberg';

export type QrMode = 'apps-script' | 'static';

export interface CapturedShot {
  id: string;
  objectUrl: string;
  blob: Blob | null;
  sourceUrl?: string; // Used when synthesized from bundled studio samples
  clipBlob?: Blob | null;
  clipUrl?: string;
  clipMimeType?: string;
  capturedAt: number;
  width: number;
  height: number;
}

export interface BoothConfig {
  storeName: string;
  receiptHeader: string;
  receiptFooter: string;
  staticQrUrl: string;
  staticQrLabel: string;
  qrMode: QrMode;
  appsScriptUrl: string;
  imgbbApiKey: string;
  imgbbExpirationSeconds: number;
  cloudflareWorkerUrl: string;
  videoEndpointUrl: string;
  countdownSeconds: 3 | 5 | 7;
  totalShots: 6 | 8;
  mirrorCamera: boolean;
  soundEnabled: boolean;
  selectedCameraId: string;
  ditherAlgorithm: DitherAlgorithm;
  thermalBrightness: number; // -40 to +40
  thermalContrast: number; // -40 to +40
  adminPin: string;
}

export interface FrameTemplate {
  id: FrameTemplateId;
  name: string;
  subtitle: string;
  bgColor: string;
  textColor: string;
  accentColor: string;
  borderColor: string;
  photoRadius: number;
  isDark: boolean;
  styleKind:
    | 'classic'
    | 'receipt'
    | 'contact-sheet'
    | 'portrait-ticket'
    | 'boarding-pass'
    | 'newspaper'
    | 'wanted-poster'
    | 'side-margin'
    | 'grid'
    | 'promo';
  thermalBest?: boolean;
  recommendedFor?: StripLayout[];
}

export interface TemplateDetails {
  guestName: string;
  fromCode: string;
  toCode: string;
  flightNo: string;
  travelDate: string;
  headline: string;
  subline: string;
  reward: string;
}

export interface FilterPreset {
  id: FilterPresetId;
  name: string;
  note: string;
  cssFilter: string;
  grayscale: boolean;
  ditherPreview: boolean;
  brightnessDelta: number;
  contrastDelta: number;
  saturation: number;
  warmth: number;
}

export interface PrintJobState {
  status: 'idle' | 'rendering' | 'printing' | 'done' | 'fallback' | 'error';
  message: string;
  qrUrl: string;
  qrSource: 'dynamic' | 'static' | 'local';
  qrUploading?: boolean;
  qrError?: string;
  videoStatus?: 'idle' | 'recording' | 'ready' | 'unavailable';
  photoRemoteUrl?: string;
  videoRemoteUrl?: string;
  expiresAt?: number;
}
