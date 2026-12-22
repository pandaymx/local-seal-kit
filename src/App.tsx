import { useCallback, useEffect, useState } from 'react';
import {
  Clock,
  Download,
  Eraser,
  FilePlus2,
  FileSpreadsheet,
  Image as ImageIcon,
  Lock,
  Menu,
  Moon,
  ShieldCheck,
  Stamp,
  Sun,
  X,
} from 'lucide-react';
import { PdfMergeSplit } from './components/PdfMergeSplit';
import { PdfSealStudio } from './components/PdfSealStudio';
import { PdfRedaction } from './components/PdfRedaction';
import { ImageConverter } from './components/ImageConverter';
import { DataConverter } from './components/DataConverter';
import { CronStudio } from './components/CronStudio';
import { CryptoLab } from './components/CryptoLab';

type ToolId = 'seal' | 'redact' | 'pdf' | 'image' | 'data' | 'cron' | 'crypto';

interface NavEntry {
  id: ToolId;
  group: 'pdf' | 'dev';
  title: string;
  sub: string;
  desc: string;
  icon: typeof Stamp;
}

const NAV_ITEMS: NavEntry[] = [
  {
    id: 'seal',
    group: 'pdf',
    title: '电子红章盖章',
    sub: '去底抠图 · 骑缝章',
    desc: '生成或从扫描件抠取透明红章，拖拽定位盖章并支持跨页骑缝章与防抠图扁平化导出',
    icon: Stamp,
  },
  {
    id: 'redact',
    group: 'pdf',
    title: '敏感脱敏抹除',
    sub: 'PII 识别 · 不可逆',
    desc: '身份证/合同/银行卡黑框抹除与斜向水印，导出时光栅化烧录并销毁底层文本对象',
    icon: Eraser,
  },
  {
    id: 'pdf',
    group: 'pdf',
    title: 'PDF 合并拆分',
    sub: '混排 · 旋转 · ZIP',
    desc: '多份 PDF 与扫描件图片自由排序合并、旋转、清除元数据，或按页码批量拆分打包',
    icon: FilePlus2,
  },
  {
    id: 'image',
    group: 'dev',
    title: '图片无损转换',
    sub: 'WebP / AVIF WASM',
    desc: '纯本地 WASM 真无损/有损 WebP 与 AVIF 批量转换，自动抹除 EXIF/GPS 信息',
    icon: ImageIcon,
  },
  {
    id: 'data',
    group: 'dev',
    title: 'Excel / JSON / SQL',
    sub: '双向互转 · 建表 DDL',
    desc: '多工作表 Excel、嵌套 JSON、SQL INSERT 双向解析导出与 TypeScript 类型推断',
    icon: FileSpreadsheet,
  },
  {
    id: 'cron',
    group: 'dev',
    title: 'Cron 表达式推演',
    sub: '5/6 位 · 时区模拟',
    desc: '支持 Linux 与 Spring/Quartz 语法，实时中文释义、24 小时触发分布与未来时间表',
    icon: Clock,
  },
  {
    id: 'crypto',
    group: 'dev',
    title: '加密与编解码演练',
    sub: 'SM3/SM4 · AES · JWT',
    desc: '纯本地哈希/HMAC、国密 SM3/SM4、AES-GCM、RSA/ECDSA 密钥对、JWT 签发验签与编解码',
    icon: Lock,
  },
];

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

interface ToastItem {
  id: number;
  message: string;
  tone: 'info' | 'success' | 'error';
}

export default function App() {
  const [activeTool, setActiveTool] = useState<ToolId>('seal');
  const [menuOpen, setMenuOpen] = useState(false);
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      const saved = localStorage.getItem('localseal-theme');
      if (saved === 'dark' || saved === 'light') return saved;
    } catch {
      // ignore storage errors
    }
    return 'light';
  });
  const [swStatus, setSwStatus] = useState<'dev' | 'installing' | 'ready' | 'error'>(
    import.meta.env.PROD ? 'installing' : 'dev',
  );
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      localStorage.setItem('localseal-theme', theme);
    } catch {
      // ignore
    }
  }, [theme]);

  // Register production offline-first Service Worker
  useEffect(() => {
    if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
    navigator.serviceWorker
      .register('./sw.js', { scope: './' })
      .then((reg) => {
        if (reg.active) {
          setSwStatus('ready');
        } else {
          const worker = reg.installing || reg.waiting;
          if (worker) {
            worker.addEventListener('statechange', () => {
              if (worker.state === 'activated') setSwStatus('ready');
            });
          } else {
            setSwStatus('ready');
          }
        }
      })
      .catch(() => setSwStatus('error'));
  }, []);

  // Capture PWA install prompt
  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  const notify = useCallback((message: string, tone: 'info' | 'success' | 'error' = 'info') => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((prev) => [...prev.slice(-3), { id, message, tone }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3600);
  }, []);

  const currentNav = NAV_ITEMS.find((n) => n.id === activeTool) ?? NAV_ITEMS[0];
  const pdfNavs = NAV_ITEMS.filter((n) => n.group === 'pdf');
  const devNavs = NAV_ITEMS.filter((n) => n.group === 'dev');

  const swLabel =
    swStatus === 'ready'
      ? '离线缓存已就绪 · 断网可用'
      : swStatus === 'dev'
        ? '开发预览模式 · 打包后启用 SW'
        : swStatus === 'installing'
          ? '正在缓存本地资源…'
          : 'SW 未激活（仅浏览器内存运行）';

  return (
    <div className="app-shell">
      <div
        className={`sidebar-backdrop ${menuOpen ? 'open' : ''}`}
        onClick={() => setMenuOpen(false)}
      />

      <aside className={`sidebar ${menuOpen ? 'open' : ''}`}>
        <div className="brand">
          <div className="brand-mark">印</div>
          <div>
            <div className="brand-title">印匣 · LocalSeal</div>
            <div className="brand-sub">离线零上传工具箱</div>
          </div>
          <button
            className="btn btn-icon btn-sm mobile-menu-btn"
            style={{ marginLeft: 'auto' }}
            onClick={() => setMenuOpen(false)}
            aria-label="关闭菜单"
          >
            <X size={15} />
          </button>
        </div>

        <div className="nav-group-label">PDF 与合同文档</div>
        <div className="nav-list">
          {pdfNavs.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                className={`nav-item ${activeTool === item.id ? 'active' : ''}`}
                onClick={() => {
                  setActiveTool(item.id);
                  setMenuOpen(false);
                }}
              >
                <Icon size={17} />
                <span className="nav-item-text">
                  <span>{item.title}</span>
                  <span className="nav-item-sub">{item.sub}</span>
                </span>
              </button>
            );
          })}
        </div>

        <div className="nav-group-label">开发者瑞士军刀</div>
        <div className="nav-list">
          {devNavs.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                className={`nav-item ${activeTool === item.id ? 'active' : ''}`}
                onClick={() => {
                  setActiveTool(item.id);
                  setMenuOpen(false);
                }}
              >
                <Icon size={17} />
                <span className="nav-item-text">
                  <span>{item.title}</span>
                  <span className="nav-item-sub">{item.sub}</span>
                </span>
              </button>
            );
          })}
        </div>

        <div className="sidebar-footer">
          <div className="privacy-card">
            <div className="privacy-card-head">
              <span className="status-dot" />
              <ShieldCheck size={14} />
              <span>100% 本地零上传</span>
            </div>
            <div className="privacy-card-body">
              所有文档解析、签章、脱敏、转换与加密均在浏览器内存中完成，CSP 严格禁止外部网络请求。
              <div style={{ marginTop: 4, fontWeight: 600, color: 'var(--safe-green)' }}>
                {swLabel}
              </div>
            </div>
          </div>
        </div>
      </aside>

      <div className="main-area">
        <header className="topbar">
          <div className="topbar-left">
            <button
              className="btn btn-icon mobile-menu-btn"
              onClick={() => setMenuOpen(true)}
              aria-label="打开菜单"
            >
              <Menu size={18} />
            </button>
            <div style={{ minWidth: 0 }}>
              <div className="topbar-title">{currentNav.title}</div>
              <div className="topbar-desc">{currentNav.desc}</div>
            </div>
          </div>

          <div className="topbar-right">
            <span className="badge badge-safe">
              <span className="status-dot" style={{ width: 6, height: 6, boxShadow: 'none' }} />
              离线安全
            </span>
            {installPrompt && (
              <button
                className="btn btn-sm btn-soft"
                onClick={async () => {
                  await installPrompt.prompt();
                  const choice = await installPrompt.userChoice;
                  if (choice.outcome === 'accepted') {
                    notify('已安装为桌面离线 PWA 应用', 'success');
                  }
                  setInstallPrompt(null);
                }}
              >
                <Download size={14} />
                安装到桌面
              </button>
            )}
            <button
              className="btn btn-icon"
              onClick={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
              title={theme === 'light' ? '切换暗色石墨主题' : '切换暖纸浅色主题'}
              aria-label="切换主题"
            >
              {theme === 'light' ? <Moon size={16} /> : <Sun size={16} />}
            </button>
          </div>
        </header>

        <main className="page-content">
          {activeTool === 'seal' && <PdfSealStudio notify={notify} />}
          {activeTool === 'redact' && <PdfRedaction notify={notify} />}
          {activeTool === 'pdf' && <PdfMergeSplit notify={notify} />}
          {activeTool === 'image' && <ImageConverter notify={notify} />}
          {activeTool === 'data' && <DataConverter notify={notify} />}
          {activeTool === 'cron' && <CronStudio notify={notify} />}
          {activeTool === 'crypto' && <CryptoLab notify={notify} />}
        </main>
      </div>

      <div className="toast-container" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.tone}`}>
            {t.message}
          </div>
        ))}
      </div>
    </div>
  );
}
