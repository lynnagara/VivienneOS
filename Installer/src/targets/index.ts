import type { OutputFormat } from '../config.ts';
import { ImgTarget } from './img.ts';
import { IsoTarget } from './iso.ts';
import type { Target, TargetOptions } from './target.ts';
import { TarTarget } from './tar.ts';
import { UsbTarget } from './usb.ts';
import { ZipTarget } from './zip.ts';


// ========================================================================= //
//                                 REGISTRY                                  //
// ========================================================================= //

/**
 * Every output format, and how to make its target. A new format is one
 * more file in targets/ and one more line here (and in FORMATS).
 */
const TARGETS: Record<OutputFormat, (o: TargetOptions) => Target> = {
  tar: o => new TarTarget(o),
  iso: o => new IsoTarget(o),
  usb: o => new UsbTarget(o),
  img: o => new ImgTarget(o),
  zip: o => new ZipTarget(o),
};

export function createTarget(format: OutputFormat, o: TargetOptions)
  : Target {
  return TARGETS[format](o);
}
