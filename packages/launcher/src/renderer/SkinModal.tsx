import { DeleteOutlined, InfoCircleOutlined, SkinOutlined, UploadOutlined } from '@ant-design/icons';
import { App as AntApp, Avatar, Button, Col, Modal, Radio, Row, Space, Tag, Typography } from 'antd';
import { useEffect, useRef, useState } from 'react';
import type { SkinModel } from '@mclink/shared';
import type { AppState } from '../shared/ipc';

const { Text } = Typography;

export function resolveTextureUrl(publicUrl: string | undefined, relativeUrl: string | null | undefined): string | null {
  if (!relativeUrl) return null;
  if (/^https?:\/\//i.test(relativeUrl)) return relativeUrl;
  if (!publicUrl) return null;
  return `${publicUrl.replace(/\/+$/, '')}${relativeUrl.startsWith('/') ? '' : '/'}${relativeUrl}`;
}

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
  size = 22,
  fallbackColor = '#1677ff',
  fallbackText = '?',
}: {
  skinUrl?: string | null;
  size?: number;
  fallbackColor?: string;
  fallbackText?: string;
}): JSX.Element {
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
      <Avatar size={size} style={{ background: fallbackColor, fontSize: Math.max(10, Math.round(size * 0.48)), flexShrink: 0 }}>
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
        borderRadius: Math.max(4, Math.round(size * 0.18)),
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
        <span style={{ color: '#fff', fontWeight: 600, fontSize: Math.max(10, Math.round(size * 0.48)) }}>
          {fallbackText}
        </span>
      ) : null}
    </span>
  );
}

function SkinBodyPreview({
  skinUrl,
  capeUrl,
  model = 'default',
  scale = 4,
}: {
  skinUrl?: string | null;
  capeUrl?: string | null;
  model?: SkinModel;
  scale?: number;
}): JSX.Element {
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

        // 正面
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

        // 背面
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

const PREVIEW_BOX_STYLE = {
  height: 176,
  border: '1px dashed #d9d9d9',
  borderRadius: 10,
  backgroundColor: '#ffffff',
  backgroundImage:
    'linear-gradient(45deg, #f5f7fa 25%, transparent 25%), linear-gradient(-45deg, #f5f7fa 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #f5f7fa 75%), linear-gradient(-45deg, transparent 75%, #f5f7fa 75%)',
  backgroundSize: '16px 16px',
  backgroundPosition: '0 0, 0 8px, 8px -8px, -8px 0',
  display: 'flex',
  flexDirection: 'column' as const,
  alignItems: 'center',
  justifyContent: 'center',
  gap: 6,
  padding: 12,
};

export function SkinModal(props: {
  open: boolean;
  state: AppState;
  onClose: () => void;
  onState: (state: AppState) => void;
}): JSX.Element {
  const { message } = AntApp.useApp();
  const [busy, setBusy] = useState(false);

  const user = props.state.account?.user;
  const publicUrl = props.state.config?.server.publicUrl;
  const skinUrl = resolveTextureUrl(publicUrl, user?.skinUrl);
  const capeUrl = resolveTextureUrl(publicUrl, user?.capeUrl);
  const model: SkinModel = user?.skinModel === 'slim' ? 'slim' : 'default';

  const handleUpload = async (kind: 'skin' | 'cape') => {
    setBusy(true);
    try {
      const next = await window.mclink.uploadTexture(kind);
      if (!next) return;
      props.onState(next);
      message.success(kind === 'skin' ? '皮肤已更新' : '披风已更新');
    } catch (error) {
      message.error(error instanceof Error ? error.message : '上传失败');
    } finally {
      setBusy(false);
    }
  };

  const handleModel = async (nextModel: SkinModel) => {
    setBusy(true);
    try {
      const next = await window.mclink.setSkinModel(nextModel);
      props.onState(next);
      message.success(nextModel === 'slim' ? '已切换为纤细模型（Alex 3px）' : '已切换为经典模型（Steve 4px）');
    } catch (error) {
      message.error(error instanceof Error ? error.message : '切换模型失败');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (kind: 'skin' | 'cape') => {
    setBusy(true);
    try {
      const next = await window.mclink.deleteTexture(kind);
      props.onState(next);
      message.success(kind === 'skin' ? '已清除自定义皮肤' : '已清除披风');
    } catch (error) {
      message.error(error instanceof Error ? error.message : '清除失败');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={props.open}
      onCancel={props.onClose}
      width={680}
      destroyOnClose
      title={
        <Space size={8}>
          <SkinOutlined />
          <span>皮肤与披风</span>
        </Space>
      }
      footer={
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <Text type="secondary" style={{ fontSize: 12 }}>
            <InfoCircleOutlined style={{ marginRight: 6 }} />
            上传后重进游戏即可生效（自动同步 Yggdrasil 签名）
          </Text>
          <Button onClick={props.onClose}>关闭</Button>
        </div>
      }
    >
      <Row gutter={[20, 16]} style={{ paddingTop: 4 }}>
        <Col xs={24} sm={13}>
          <Space direction="vertical" size={10} style={{ width: '100%' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <Text strong>角色皮肤</Text>
              <Tag style={{ marginInlineEnd: 0 }}>{model === 'slim' ? '纤细 3px' : '经典 4px'}</Tag>
            </div>
            <div style={PREVIEW_BOX_STYLE}>
              {skinUrl || capeUrl ? (
                <>
                  <SkinBodyPreview skinUrl={skinUrl} capeUrl={capeUrl} model={model} scale={4} />
                  <Text type="secondary" style={{ fontSize: 11 }}>
                    {skinUrl && capeUrl ? '正面 · 背面（含披风叠加）' : skinUrl ? '正面 · 背面' : '仅披风预览'}
                  </Text>
                </>
              ) : (
                <Text type="secondary">未设置自定义皮肤</Text>
              )}
            </div>
            <Radio.Group
              value={model}
              disabled={busy}
              onChange={(event) => void handleModel(event.target.value as SkinModel)}
            >
              <Radio value="default">经典（Steve 4px）</Radio>
              <Radio value="slim">纤细（Alex 3px）</Radio>
            </Radio.Group>
            <Space>
              <Button type="primary" icon={<UploadOutlined />} loading={busy} onClick={() => void handleUpload('skin')}>
                上传皮肤 PNG
              </Button>
              {skinUrl ? (
                <Button danger icon={<DeleteOutlined />} disabled={busy} onClick={() => void handleDelete('skin')}>
                  清除
                </Button>
              ) : null}
            </Space>
            <Text type="secondary" style={{ fontSize: 12 }}>
              支持 64×64、64×32、128×128 或 128×64 PNG，不超过 256 KB。
            </Text>
          </Space>
        </Col>

        <Col xs={24} sm={11}>
          <Space direction="vertical" size={10} style={{ width: '100%' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <Text strong>披风</Text>
              <Tag color={capeUrl ? 'green' : 'default'} style={{ marginInlineEnd: 0 }}>
                {capeUrl ? '已启用' : '未设置'}
              </Tag>
            </div>
            <div style={PREVIEW_BOX_STYLE}>
              {capeUrl ? (
                <>
                  <img
                    src={capeUrl}
                    alt="披风贴图"
                    style={{ width: 128, height: 64, objectFit: 'contain', imageRendering: 'pixelated' }}
                  />
                  <Text type="secondary" style={{ fontSize: 11 }}>
                    披风贴图
                  </Text>
                </>
              ) : (
                <Text type="secondary">未设置披风</Text>
              )}
            </div>
            <div style={{ height: 22 }} />
            <Space>
              <Button icon={<UploadOutlined />} loading={busy} onClick={() => void handleUpload('cape')}>
                上传披风 PNG
              </Button>
              {capeUrl ? (
                <Button danger icon={<DeleteOutlined />} disabled={busy} onClick={() => void handleDelete('cape')}>
                  清除
                </Button>
              ) : null}
            </Space>
            <Text type="secondary" style={{ fontSize: 12 }}>
              支持 64×32 或 128×64 PNG，不超过 256 KB。
            </Text>
          </Space>
        </Col>
      </Row>
    </Modal>
  );
}
