import { Avatar } from 'antd';
import { useEffect, useRef, useState } from 'react';
import type { SkinModel } from '@mclink/shared';

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('load failed'));
    img.src = src;
  });
}

function drawPart(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  scale: number,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
  mirrorX = false,
): void {
  if (!mirrorX) {
    ctx.drawImage(img, sx * scale, sy * scale, sw * scale, sh * scale, dx, dy, dw, dh);
    return;
  }
  ctx.save();
  ctx.translate(dx + dw, dy);
  ctx.scale(-1, 1);
  ctx.drawImage(img, sx * scale, sy * scale, sw * scale, sh * scale, 0, 0, dw, dh);
  ctx.restore();
}

export function SkinHead({
  skinUrl,
  size = 34,
  fallbackColor = '#1677ff',
  fallbackText = '?',
}: {
  skinUrl?: string | null;
  size?: number;
  fallbackColor?: string;
  fallbackText?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!skinUrl) {
      setLoaded(false);
      return;
    }
    let cancelled = false;
    setLoaded(false);
    loadImage(skinUrl)
      .then((img) => {
        if (cancelled) return;
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        const s = img.width / 64;
        ctx.clearRect(0, 0, size, size);
        ctx.imageSmoothingEnabled = false;
        // 头部正面 + 帽子外层
        drawPart(ctx, img, s, 8, 8, 8, 8, 0, 0, size, size);
        drawPart(ctx, img, s, 40, 8, 8, 8, 0, 0, size, size);
        setLoaded(true);
      })
      .catch(() => {
        if (!cancelled) setLoaded(false);
      });
    return () => {
      cancelled = true;
    };
  }, [skinUrl, size]);

  if (!skinUrl) {
    return (
      <Avatar size={size} style={{ background: fallbackColor, fontSize: Math.round(size * 0.42), flexShrink: 0 }}>
        {fallbackText}
      </Avatar>
    );
  }

  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: size,
        height: size,
        borderRadius: Math.max(4, Math.round(size * 0.14)),
        overflow: 'hidden',
        flexShrink: 0,
        background: loaded ? 'transparent' : fallbackColor,
      }}
    >
      <canvas
        ref={canvasRef}
        width={size}
        height={size}
        style={{
          width: size,
          height: size,
          display: loaded ? 'block' : 'none',
          imageRendering: 'pixelated',
        }}
      />
      {!loaded ? (
        <span style={{ color: '#fff', fontWeight: 600, fontSize: Math.round(size * 0.42) }}>{fallbackText}</span>
      ) : null}
    </span>
  );
}

export function SkinBodyPreview({
  skinUrl,
  capeUrl,
  model = 'default',
  scale = 4,
}: {
  skinUrl?: string | null;
  capeUrl?: string | null;
  model?: SkinModel;
  scale?: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const armW = model === 'slim' ? 3 : 4;
  const charW = 8 + armW * 2;
  const gap = 8;
  const logicalW = charW * 2 + gap;
  const logicalH = 32;
  const canvasW = logicalW * scale;
  const canvasH = logicalH * scale;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvasW, canvasH);
    ctx.imageSmoothingEnabled = false;

    let cancelled = false;
    Promise.all([
      skinUrl ? loadImage(skinUrl).catch(() => null) : Promise.resolve(null),
      capeUrl ? loadImage(capeUrl).catch(() => null) : Promise.resolve(null),
    ]).then(([skin, cape]) => {
      if (cancelled) return;
      ctx.clearRect(0, 0, canvasW, canvasH);
      ctx.imageSmoothingEnabled = false;

      if (skin) {
        const s = skin.width / 64;
        const legacy = skin.height * 2 === skin.width;
        const backX = charW + gap;
        const p = (sx: number, sy: number, sw: number, sh: number, dx: number, dy: number, mirrorX = false) =>
          drawPart(ctx, skin, s, sx, sy, sw, sh, dx * scale, dy * scale, sw * scale, sh * scale, mirrorX);

        // 正面（人物右侧 = 画面左侧）
        p(8, 8, 8, 8, armW, 0);
        p(40, 8, 8, 8, armW, 0);
        p(20, 20, 8, 12, armW, 8);
        if (!legacy) p(20, 36, 8, 12, armW, 8);
        p(44, 20, armW, 12, 0, 8);
        if (!legacy) p(44, 36, armW, 12, 0, 8);
        if (legacy) {
          p(44, 20, armW, 12, armW + 8, 8, true);
        } else {
          p(36, 52, armW, 12, armW + 8, 8);
          p(52, 52, armW, 12, armW + 8, 8);
        }
        p(4, 20, 4, 12, armW, 20);
        if (!legacy) p(4, 36, 4, 12, armW, 20);
        if (legacy) {
          p(4, 20, 4, 12, armW + 4, 20, true);
        } else {
          p(20, 52, 4, 12, armW + 4, 20);
          p(4, 52, 4, 12, armW + 4, 20);
        }

        // 背面（人物左侧 = 画面左侧）
        const armBackX = 44 + armW + 4;
        const leftArmBackX = 36 + armW + 4;
        const leftSleeveBackX = 52 + armW + 4;
        p(24, 8, 8, 8, backX + armW, 0);
        p(56, 8, 8, 8, backX + armW, 0);
        p(32, 20, 8, 12, backX + armW, 8);
        if (!legacy) p(32, 36, 8, 12, backX + armW, 8);
        if (legacy) {
          p(armBackX, 20, armW, 12, backX, 8, true);
        } else {
          p(leftArmBackX, 52, armW, 12, backX, 8);
          p(leftSleeveBackX, 52, armW, 12, backX, 8);
        }
        p(armBackX, 20, armW, 12, backX + armW + 8, 8);
        if (!legacy) p(armBackX, 36, armW, 12, backX + armW + 8, 8);
        if (legacy) {
          p(12, 20, 4, 12, backX + armW, 20, true);
        } else {
          p(28, 52, 4, 12, backX + armW, 20);
          p(12, 52, 4, 12, backX + armW, 20);
        }
        p(12, 20, 4, 12, backX + armW + 4, 20);
        if (!legacy) p(12, 36, 4, 12, backX + armW + 4, 20);
      }

      if (cape) {
        const cs = cape.width / 64;
        const backX = skin ? charW + gap + armW - 1 : Math.floor((logicalW - 10) / 2);
        drawPart(ctx, cape, cs, 1, 1, 10, 16, backX * scale, 8 * scale, 10 * scale, 16 * scale);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [skinUrl, capeUrl, model, scale, canvasW, canvasH, armW, charW, logicalW]);

  return (
    <canvas
      ref={canvasRef}
      width={canvasW}
      height={canvasH}
      style={{ width: canvasW, height: canvasH, imageRendering: 'pixelated', display: 'block' }}
    />
  );
}
