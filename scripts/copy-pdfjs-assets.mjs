/**
 * دارایی‌های pdf.js از node_modules به `public/pdfjs/` — docs/plans/smart-entry.md (PDF در مرورگر به عکس).
 *
 * worker، فونت‌های استاندارد، cmap و wasm (عکس JBIG2/JPX در PDFهای اسکن‌شده) از سرور خودمان سرو می‌شوند،
 * نه CDN. نسخه‌ی worker باید دقیقاً با کتابخانه یکی باشد؛ پس با هر ارتقای `pdfjs-dist` این را اجرا و
 * نتیجه را کامیت کنید (استقرار `next build` خام می‌زند و prebuild ندارد).
 *
 *   node scripts/copy-pdfjs-assets.mjs
 */
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";

const source = path.join(process.cwd(), "node_modules", "pdfjs-dist");
const target = path.join(process.cwd(), "public", "pdfjs");
if (!existsSync(source)) {
  console.error("pdfjs-dist نصب نیست — pnpm install");
  process.exit(1);
}
rmSync(target, { recursive: true, force: true });
mkdirSync(target, { recursive: true });
// همان نسخه‌ی legacy که مرورگر ایمپورت می‌کند — گوشی‌های قدیمی‌تر Promise.withResolvers ندارند
cpSync(path.join(source, "legacy", "build", "pdf.worker.min.mjs"), path.join(target, "pdf.worker.min.mjs"));
for (const folder of ["cmaps", "standard_fonts", "wasm", "iccs"]) {
  cpSync(path.join(source, folder), path.join(target, folder), { recursive: true });
}
console.log("✓ pdf.js در public/pdfjs کپی شد");
