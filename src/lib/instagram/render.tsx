import 'server-only';
import { ImageResponse } from 'next/og';
import sharp from 'sharp';
import { InstagramCard, IMAGE_SIZES, type ImageFormat } from './card';
import type { InstagramProject } from './content';
import { loadInstagramFonts } from './fonts';

export const isImageFormat = (value: unknown): value is ImageFormat => value === 'post' || value === 'story';

/** Instagram accepts JPEG only, so the PNG of next/og is converted with sharp. */
export async function renderInstagramImage(project: InstagramProject, format: ImageFormat): Promise<Buffer> {
  const { fonts, measure } = await loadInstagramFonts();
  const png = await new ImageResponse(<InstagramCard project={project} format={format} measure={measure} />, { ...IMAGE_SIZES[format], fonts }).arrayBuffer();
  return sharp(Buffer.from(png)).flatten({ background: '#F6F5EF' }).jpeg({ quality: 92, chromaSubsampling: '4:4:4' }).toBuffer();
}
