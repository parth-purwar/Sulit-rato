/**
 * WebUSB ESC/POS thermal receipt printer driver for 80mm printers (576px @ 203 DPI).
 * Converts a monochrome HTMLCanvasElement to GS v 0 raster bit-image bytes
 * and appends feed + auto-cut (GS V 66 0).
 */

interface USBEndpointLike {
  endpointNumber: number;
  direction: 'in' | 'out';
  type: 'bulk' | 'interrupt' | 'isochronous';
}

interface USBAlternateLike {
  endpoints: USBEndpointLike[];
}

interface USBInterfaceLike {
  interfaceNumber: number;
  alternate: USBAlternateLike;
}

interface USBConfigurationLike {
  interfaces: USBInterfaceLike[];
}

interface USBDeviceLike {
  productName?: string;
  manufacturerName?: string;
  configuration: USBConfigurationLike | null;
  opened: boolean;
  open(): Promise<void>;
  close(): Promise<void>;
  selectConfiguration(configurationValue: number): Promise<void>;
  claimInterface(interfaceNumber: number): Promise<void>;
  transferOut(endpointNumber: number, data: BufferSource): Promise<unknown>;
}

interface NavigatorWithUSB extends Navigator {
  usb?: {
    requestDevice(options: {filters: Array<{classCode?: number}>}): Promise<USBDeviceLike>;
  };
}

class ThermalPrinterClient {
  private device: USBDeviceLike | null = null;
  private endpointNumber: number | null = null;

  public isSupported(): boolean {
    return typeof navigator !== 'undefined' && Boolean((navigator as NavigatorWithUSB).usb);
  }

  public isConnected(): boolean {
    return Boolean(this.device && this.device.opened && this.endpointNumber !== null);
  }

  public getPrinterName(): string {
    if (!this.device) return 'Not connected';
    return this.device.productName || this.device.manufacturerName || 'USB Thermal Printer';
  }

  public async connect(): Promise<string> {
    const nav = navigator as NavigatorWithUSB;
    if (!nav.usb) {
      throw new Error('WebUSB is unavailable in this browser. Use Android Chrome or print fallback.');
    }

    // Class 7 = Printer; fallback empty filters allow generic USB-serial thermal adapters
    const device = await nav.usb.requestDevice({
      filters: [{classCode: 7}],
    });

    await device.open();
    if (!device.configuration) {
      await device.selectConfiguration(1);
    }

    const iface = device.configuration?.interfaces[0];
    if (!iface) {
      throw new Error('No USB interface found on printer');
    }

    await device.claimInterface(iface.interfaceNumber);
    const outEndpoint = iface.alternate.endpoints.find((ep) => ep.direction === 'out');
    if (!outEndpoint) {
      throw new Error('No OUT endpoint found on printer');
    }

    this.device = device;
    this.endpointNumber = outEndpoint.endpointNumber;
    return this.getPrinterName();
  }

  public async disconnect(): Promise<void> {
    if (this.device && this.device.opened) {
      try {
        await this.device.close();
      } catch {
        // Ignore disconnect race
      }
    }
    this.device = null;
    this.endpointNumber = null;
  }

  private canvasToEscPosRaster(canvas: HTMLCanvasElement, copies = 1): Uint8Array {
    const width = canvas.width;
    const height = canvas.height;
    const bytesPerRow = Math.ceil(width / 8);
    const ctx = canvas.getContext('2d', {willReadFrequently: true});
    if (!ctx) throw new Error('Unable to read thermal canvas');

    const imgData = ctx.getImageData(0, 0, width, height).data;
    const chunks: Uint8Array[] = [];

    // Initialize printer: ESC @
    chunks.push(new Uint8Array([0x1b, 0x40]));

    for (let copy = 0; copy < copies; copy++) {
      // Slice vertically into 128px bands to avoid overflowing small printer buffers
      const bandHeight = 128;
      for (let y0 = 0; y0 < height; y0 += bandHeight) {
        const bh = Math.min(bandHeight, height - y0);
        const header = new Uint8Array([
          0x1d,
          0x76,
          0x30,
          0x00, // Normal mode
          bytesPerRow & 0xff,
          (bytesPerRow >> 8) & 0xff,
          bh & 0xff,
          (bh >> 8) & 0xff,
        ]);
        const band = new Uint8Array(bytesPerRow * bh);

        for (let row = 0; row < bh; row++) {
          const y = y0 + row;
          for (let x = 0; x < width; x++) {
            const p = (y * width + x) * 4;
            const lum = imgData[p] * 0.299 + imgData[p + 1] * 0.587 + imgData[p + 2] * 0.114;
            if (lum < 128) {
              const byteIdx = row * bytesPerRow + (x >> 3);
              band[byteIdx] |= 0x80 >> (x & 7);
            }
          }
        }
        chunks.push(header, band);
      }

      // Feed 4 lines + partial auto-cut (GS V 66 0)
      chunks.push(new Uint8Array([0x1b, 0x64, 0x04, 0x1d, 0x56, 0x42, 0x00]));
    }

    const totalLen = chunks.reduce((sum, c) => sum + c.length, 0);
    const out = new Uint8Array(totalLen);
    let offset = 0;
    for (const c of chunks) {
      out.set(c, offset);
      offset += c.length;
    }
    return out;
  }

  public async printCanvas(canvas: HTMLCanvasElement, copies = 1): Promise<void> {
    if (!this.device || !this.endpointNumber) {
      throw new Error('Printer not connected');
    }
    const payload = this.canvasToEscPosRaster(canvas, copies);
    // Transfer in 16KB chunks for Android USB stability
    const chunkSize = 16384;
    for (let i = 0; i < payload.length; i += chunkSize) {
      const slice = payload.slice(i, Math.min(i + chunkSize, payload.length));
      await this.device.transferOut(this.endpointNumber, slice);
    }
  }

  public async printTestPage(storeName: string): Promise<void> {
    const c = document.createElement('canvas');
    c.width = 576;
    c.height = 300;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, 576, 300);
    ctx.fillStyle = '#000000';
    ctx.textAlign = 'center';
    ctx.font = '700 32px sans-serif';
    ctx.fillText(storeName.toUpperCase(), 288, 70);
    ctx.font = '500 20px monospace';
    ctx.fillText('80MM THERMAL TEST RECEIPT', 288, 120);
    ctx.fillText('WIDTH: 576PX @ 203 DPI', 288, 158);
    ctx.fillText('AUTO-CUT: GS V 66 0', 288, 196);
    ctx.fillRect(88, 224, 400, 4);
    ctx.font = '500 18px monospace';
    ctx.fillText('READY FOR GUEST SESSIONS', 288, 264);

    if (this.isConnected()) {
      await this.printCanvas(c, 1);
    } else {
      window.print();
    }
  }
}

export const thermalPrinter = new ThermalPrinterClient();
