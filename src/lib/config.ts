import type {BoothConfig, TemplateDetails} from '../types';

export const CONFIG_STORAGE_KEY = 'fourcut_kiosk_config_v1';

export const DEMO_STUDIO_IMAGES = [
  '/src/assets/images/booth_demo_pose1_1798819041391.jpg',
  '/src/assets/images/booth_demo_pose2_1798819041880.jpg',
  '/src/assets/images/booth_demo_pose3_1798819044373.jpg',
  '/src/assets/images/booth_demo_pose4_1798819045804.jpg',
] as const;

export const APPS_SCRIPT_UPLOAD_URL =
  'https://script.google.com/macros/s/AKfycbw1EajY9VAnO7Fka0O6RaMjS94EvnTro9nJkxy9OvePabgfONANckERhTz4SzG8uQrbqQ/exec';

export const DEFAULT_CONFIG: BoothConfig = {
  storeName: 'SULIT-RATO',
  receiptHeader: 'SELF PHOTO BOOTH · THERMAL STUDIO',
  receiptFooter: 'THANK YOU FOR VISITING · @SULITRATO',
  staticQrUrl: 'https://sulitrato.studio/memories',
  staticQrLabel: 'Scan for digital keepsake',
  qrMode: 'apps-script',
  appsScriptUrl: APPS_SCRIPT_UPLOAD_URL,
  imgbbApiKey: '',
  imgbbExpirationSeconds: 86400,
  cloudflareWorkerUrl: '',
  videoEndpointUrl: '',
  countdownSeconds: 5,
  totalShots: 6,
  mirrorCamera: true,
  soundEnabled: true,
  selectedCameraId: '',
  ditherAlgorithm: 'atkinson',
  thermalBrightness: 10,
  thermalContrast: 16,
  adminPin: '1234',
};

export function createDefaultTemplateDetails(): TemplateDetails {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  return {
    guestName: 'PASSENGER 01',
    fromCode: 'MNL',
    toCode: 'SEL',
    flightNo: 'SR-404',
    travelDate: `${yyyy}-${mm}-${dd}`,
    headline: 'LOCAL ICONS SPOTTED',
    subline: 'Caught smiling inside the Sulit-rato booth',
    reward: '₱1,000,000',
  };
}

export function loadConfig(): BoothConfig {
  try {
    const raw = localStorage.getItem(CONFIG_STORAGE_KEY);
    if (!raw) return {...DEFAULT_CONFIG};
    const parsed = JSON.parse(raw) as Partial<BoothConfig>;
    // Upgrade unmodified previous default branding to Sulit-rato
    const migrated: Partial<BoothConfig> = {...parsed};
    if (migrated.storeName === 'FOURCUT STUDIO') {
      migrated.storeName = DEFAULT_CONFIG.storeName;
    }
    if (migrated.receiptFooter === 'THANK YOU FOR VISITING · TAG @FOURCUT') {
      migrated.receiptFooter = DEFAULT_CONFIG.receiptFooter;
    }
    // Migrate previous third-party / default static modes to Google Apps Script endpoint
    if (
      !migrated.appsScriptUrl ||
      (migrated.qrMode as string) === 'imgbb' ||
      (migrated.qrMode as string) === 'cloudflare' ||
      !migrated.qrMode
    ) {
      migrated.appsScriptUrl = DEFAULT_CONFIG.appsScriptUrl;
      migrated.qrMode = 'apps-script';
    }
    return {
      ...DEFAULT_CONFIG,
      ...migrated,
    };
  } catch {
    return {...DEFAULT_CONFIG};
  }
}

export function saveConfig(config: BoothConfig): void {
  try {
    localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage quota errors in restricted kiosk sandboxes
  }
}

export function formatReceiptDate(date = new Date()): string {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  return `${yyyy}.${mm}.${dd}  ${hh}:${min}`;
}

export function generateReceiptNumber(date = new Date()): string {
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const seq = String(Math.floor(date.getTime() / 1000) % 10000).padStart(4, '0');
  return `NO.${mm}${dd}-${seq}`;
}
