import type {
  RasterValidationResult,
  ReadabilityGuardResult,
  SanitizeResult,
  ThemeRecipe,
} from "../shared/types.ts";

export const MAX_SVG_BYTES = 512 * 1024;
export const MAX_RASTER_BYTES = 4 * 1024 * 1024;

const SVG_XMLNS = "http://www.w3.org/2000/svg";
const XML_NAME_RE = /^[A-Za-z_][A-Za-z0-9._:-]*$/;
const VALID_ENTITY_RE = /^&(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);/;
const FORBIDDEN_TAG_LOCAL_NAMES = new Set([
  "script",
  "foreignobject",
  "iframe",
  "object",
  "embed",
  "applet",
]);
const SMIL_TAG_LOCAL_NAMES = new Set([
  "set",
  "animate",
  "animatetransform",
  "animatemotion",
]);
const SMIL_FORBIDDEN_TARGET_ATTRS = new Set([
  "href",
  "src",
  "action",
  "formaction",
  "style",
]);
const SMIL_VALUE_ATTRS = new Set(["to", "from", "values", "by"]);
const EVENT_HANDLER_ATTR_RE = /^on[a-z]+$/i;
const EXTERNAL_URL_RE = /^(?:https?:|file:|ftp:|\/\/)/i;
const EXTERNAL_URL_ANYWHERE_RE = /(?:https?:|file:|ftp:)\/\//i;
const DANGEROUS_SCHEME_RE = /(?:javascript|vbscript)\s*:|data\s*:\s*text\/html/i;
const CSS_URL_RE = /url\(\s*([^)]*?)\s*\)/gi;

function decodeXmlEntities(input: string): string {
  if (!input.includes("&")) {
    return input;
  }
  return input.replace(
    /&(?:#x([0-9a-fA-F]+)|#(\d+)|(amp|lt|gt|quot|apos));/g,
    (full, hex: string | undefined, dec: string | undefined, named: string | undefined) => {
      if (hex !== undefined) {
        const cp = Number.parseInt(hex, 16);
        if (cp >= 0 && cp <= 0x10ffff) {
          try {
            return String.fromCodePoint(cp);
          } catch {
            return full;
          }
        }
        return full;
      }
      if (dec !== undefined) {
        const cp = Number.parseInt(dec, 10);
        if (cp >= 0 && cp <= 0x10ffff) {
          try {
            return String.fromCodePoint(cp);
          } catch {
            return full;
          }
        }
        return full;
      }
      switch (named) {
        case "amp":
          return "&";
        case "lt":
          return "<";
        case "gt":
          return ">";
        case "quot":
          return '"';
        case "apos":
          return "'";
        default:
          return full;
      }
    },
  );
}

function normalizeCssForSecurity(css: string): string {
  const decodedXml = decodeXmlEntities(css);
  // Strip CSS comments (including unterminated trailing comment)
  const noComments = decodedXml.replace(/\/\*[\s\S]*?(?:\*\/|$)/g, "");
  // Decode CSS hex escapes (\HHHHHH optional single whitespace) and literal backslash escapes
  return noComments.replace(
    /\\([0-9a-fA-F]{1,6})[ \t\r\n\f]?|\\([^\r\n\f0-9a-fA-F])/g,
    (full, hex: string | undefined, lit: string | undefined) => {
      if (hex !== undefined) {
        const cp = Number.parseInt(hex, 16);
        if (cp >= 0 && cp <= 0x10ffff) {
          try {
            return String.fromCodePoint(cp);
          } catch {
            return full;
          }
        }
        return full;
      }
      return lit ?? full;
    },
  );
}

function isWhitespace(ch: string): boolean {
  return ch === " " || ch === "\t" || ch === "\n" || ch === "\r";
}

function getLocalName(qname: string): string {
  const idx = qname.lastIndexOf(":");
  return (idx >= 0 ? qname.slice(idx + 1) : qname).toLowerCase();
}

function checkEntities(text: string, context: string, errors: string[]): void {
  let idx = text.indexOf("&");
  while (idx !== -1) {
    const slice = text.slice(idx);
    if (!VALID_ENTITY_RE.test(slice)) {
      errors.push(`Unescaped '&' or invalid XML entity in ${context}`);
      return;
    }
    idx = text.indexOf("&", idx + 1);
  }
}

function checkCssUrlsAndImports(css: string, context: string, errors: string[]): void {
  const normalized = normalizeCssForSecurity(css);
  if (/@import\b/i.test(normalized)) {
    errors.push(`Forbidden @import rule in ${context}`);
  }
  if (DANGEROUS_SCHEME_RE.test(normalized)) {
    errors.push(`Forbidden script/HTML URI scheme in ${context}`);
  }
  if (/\bexpression\s*\(/i.test(normalized)) {
    errors.push(`Forbidden CSS expression() in ${context}`);
  }

  CSS_URL_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = CSS_URL_RE.exec(normalized)) !== null) {
    const rawTarget = match[1].trim().replace(/^['"]|['"]$/g, "").trim();
    if (!rawTarget.startsWith("#")) {
      errors.push(
        `External or non-fragment url(${rawTarget}) is not allowed in ${context}`,
      );
    }
  }
}

function checkAttributeSecurity(
  tagName: string,
  attrName: string,
  attrValue: string,
  errors: string[],
): void {
  const lowerAttr = attrName.toLowerCase();
  const localAttr = getLocalName(attrName);
  const localTag = getLocalName(tagName);

  if (EVENT_HANDLER_ATTR_RE.test(localAttr) || EVENT_HANDLER_ATTR_RE.test(lowerAttr)) {
    errors.push(`Forbidden event handler attribute "${attrName}" on <${tagName}>`);
    return;
  }

  // XML namespace declarations legitimately contain http://www.w3.org/... URIs.
  if (lowerAttr === "xmlns" || lowerAttr.startsWith("xmlns:")) {
    return;
  }

  const decodedValue = decodeXmlEntities(attrValue);
  const normalizedCssValue = normalizeCssForSecurity(attrValue);

  if (
    DANGEROUS_SCHEME_RE.test(decodedValue) ||
    DANGEROUS_SCHEME_RE.test(normalizedCssValue)
  ) {
    errors.push(`Forbidden URI scheme in attribute "${attrName}" on <${tagName}>`);
  }

  if (
    localAttr === "href" ||
    localAttr === "src" ||
    localAttr === "action" ||
    localAttr === "formaction"
  ) {
    const trimmed = decodedValue.trim();
    if (
      EXTERNAL_URL_RE.test(trimmed) ||
      (trimmed.length > 0 && !trimmed.startsWith("#"))
    ) {
      errors.push(
        `External or non-fragment reference "${trimmed}" in "${attrName}" on <${tagName}> is not allowed`,
      );
    }
  }

  // Guard SMIL animation elements against mutating link/script/style targets or injecting URLs.
  if (SMIL_TAG_LOCAL_NAMES.has(localTag)) {
    if (localAttr === "attributename") {
      const targetAttr = decodedValue.trim();
      const targetLocal = getLocalName(targetAttr);
      if (
        SMIL_FORBIDDEN_TARGET_ATTRS.has(targetLocal) ||
        EVENT_HANDLER_ATTR_RE.test(targetLocal) ||
        EVENT_HANDLER_ATTR_RE.test(targetAttr)
      ) {
        errors.push(
          `Forbidden SMIL attributeName "${targetAttr}" on <${tagName}>`,
        );
      }
    }
    if (SMIL_VALUE_ATTRS.has(localAttr)) {
      if (
        EXTERNAL_URL_RE.test(decodedValue.trim()) ||
        EXTERNAL_URL_ANYWHERE_RE.test(decodedValue)
      ) {
        errors.push(
          `Forbidden external URL in SMIL attribute "${attrName}" on <${tagName}>`,
        );
      }
    }
  }

  if (
    lowerAttr === "style" ||
    /url\s*\(/i.test(decodedValue) ||
    /url\s*\(/i.test(normalizedCssValue)
  ) {
    checkCssUrlsAndImports(attrValue, `attribute "${attrName}" on <${tagName}>`, errors);
  }
}

export function validateSvgXml(
  svg: string,
  opts?: { maxBytes?: number },
): SanitizeResult {
  const errors: string[] = [];
  const maxBytes = opts?.maxBytes ?? MAX_SVG_BYTES;

  if (typeof svg !== "string") {
    return { ok: false, errors: ["SVG input must be a string"], byteLength: 0 };
  }

  const byteLength = Buffer.byteLength(svg, "utf8");
  if (byteLength === 0) {
    return { ok: false, errors: ["SVG content is empty"], byteLength: 0 };
  }
  if (byteLength > maxBytes) {
    errors.push(
      `SVG exceeds maximum size limit (${byteLength} bytes > ${maxBytes} bytes)`,
    );
  }
  if (svg.includes("\0")) {
    errors.push("SVG contains null bytes");
  }

  // Strip optional UTF-8 BOM for parsing.
  const src = svg.charCodeAt(0) === 0xfeff ? svg.slice(1) : svg;
  const len = src.length;
  let pos = 0;

  const stack: string[] = [];
  let rootCount = 0;
  let rootTagName: string | null = null;
  let rootXmlns: string | null = null;
  let inStyleDepth = 0;

  while (pos < len) {
    const lt = src.indexOf("<", pos);
    const textEnd = lt === -1 ? len : lt;

    if (textEnd > pos) {
      const text = src.slice(pos, textEnd);
      if (stack.length === 0) {
        if (text.trim().length > 0) {
          errors.push("Unexpected non-whitespace text outside root <svg> element");
        }
      } else {
        if (text.includes("]]>")) {
          errors.push("Unescaped ']]>' sequence in XML text content");
        }
        checkEntities(
          text,
          inStyleDepth > 0 ? "<style> element" : `<${stack[stack.length - 1]}> text`,
          errors,
        );
        if (inStyleDepth > 0) {
          checkCssUrlsAndImports(text, "<style> element", errors);
        }
      }
    }

    if (lt === -1) {
      break;
    }

    pos = lt;

    // Comment: <!-- ... -->
    if (src.startsWith("<!--", pos)) {
      const closeIdx = src.indexOf("-->", pos + 4);
      if (closeIdx === -1) {
        errors.push("Unclosed XML comment");
        break;
      }
      const body = src.slice(pos + 4, closeIdx);
      if (body.includes("--") || body.endsWith("-")) {
        errors.push("Invalid '--' sequence inside XML comment");
      }
      pos = closeIdx + 3;
      continue;
    }

    // CDATA: <![CDATA[ ... ]]>
    if (src.startsWith("<![CDATA[", pos)) {
      if (stack.length === 0) {
        errors.push("CDATA section is not allowed outside root <svg>");
      }
      const closeIdx = src.indexOf("]]>", pos + 9);
      if (closeIdx === -1) {
        errors.push("Unclosed CDATA section");
        break;
      }
      const cdataBody = src.slice(pos + 9, closeIdx);
      if (inStyleDepth > 0) {
        checkCssUrlsAndImports(cdataBody, "<style> CDATA", errors);
      }
      pos = closeIdx + 3;
      continue;
    }

    // DOCTYPE / ENTITY / other markup declarations are strictly forbidden.
    if (src.startsWith("<!", pos)) {
      const snippet = src.slice(pos, pos + 16).toUpperCase();
      if (snippet.startsWith("<!DOCTYPE")) {
        errors.push("Forbidden <!DOCTYPE declaration in SVG");
      } else if (snippet.startsWith("<!ENTITY")) {
        errors.push("Forbidden <!ENTITY declaration in SVG");
      } else {
        errors.push("Forbidden XML declaration construct (<!...) in SVG");
      }
      const closeIdx = src.indexOf(">", pos + 2);
      if (closeIdx === -1) {
        break;
      }
      pos = closeIdx + 1;
      continue;
    }

    // Processing Instruction: <?...?>
    // Only allow a plain XML declaration `<?xml ...?>` in the document prolog.
    if (src.startsWith("<?", pos)) {
      const closeIdx = src.indexOf("?>", pos + 2);
      if (closeIdx === -1) {
        errors.push("Unclosed XML processing instruction");
        break;
      }
      const piBody = src.slice(pos + 2, closeIdx);
      const targetMatch = /^([A-Za-z_][A-Za-z0-9._:-]*)(?:[\s]|$)/.exec(piBody);
      const piTarget = targetMatch?.[1] ?? "";
      const isPlainXmlDecl =
        piTarget === "xml" &&
        stack.length === 0 &&
        rootCount === 0 &&
        !/\bhref\b/i.test(piBody) &&
        !EXTERNAL_URL_ANYWHERE_RE.test(piBody);
      if (!isPlainXmlDecl) {
        errors.push(
          `Forbidden XML processing instruction <?${piTarget || "unknown"}?> in SVG`,
        );
      }
      pos = closeIdx + 2;
      continue;
    }

    // Closing tag: </name>
    if (src.startsWith("</", pos)) {
      pos += 2;
      const nameStart = pos;
      while (pos < len && !isWhitespace(src[pos]) && src[pos] !== ">") {
        pos += 1;
      }
      const tagName = src.slice(nameStart, pos);
      while (pos < len && isWhitespace(src[pos])) {
        pos += 1;
      }
      if (pos >= len || src[pos] !== ">") {
        errors.push(`Malformed closing tag </${tagName}>`);
        break;
      }
      pos += 1;

      if (!XML_NAME_RE.test(tagName)) {
        errors.push(`Invalid closing tag name </${tagName}>`);
        continue;
      }
      const expected = stack.pop();
      if (expected !== tagName) {
        errors.push(
          `Mismatched closing tag </${tagName}> (expected </${expected ?? "none"}>)`,
        );
        break;
      }
      if (getLocalName(tagName) === "style" && inStyleDepth > 0) {
        inStyleDepth -= 1;
      }
      continue;
    }

    // Opening or self-closing tag: <name ...>
    pos += 1;
    const nameStart = pos;
    while (
      pos < len &&
      !isWhitespace(src[pos]) &&
      src[pos] !== ">" &&
      src[pos] !== "/"
    ) {
      pos += 1;
    }
    const tagName = src.slice(nameStart, pos);
    if (!XML_NAME_RE.test(tagName)) {
      errors.push(`Invalid XML tag name "<${tagName}"`);
      break;
    }

    const localTag = getLocalName(tagName);
    if (FORBIDDEN_TAG_LOCAL_NAMES.has(localTag)) {
      errors.push(`Forbidden element <${tagName}> in SVG`);
    }

    const isRoot = stack.length === 0;
    if (isRoot) {
      rootCount += 1;
      if (rootCount === 1) {
        rootTagName = tagName;
      } else {
        errors.push("SVG must contain exactly one root element");
      }
    }

    const seenAttrs = new Set<string>();
    let selfClosing = false;
    let tagClosed = false;

    while (pos < len) {
      while (pos < len && isWhitespace(src[pos])) {
        pos += 1;
      }
      if (pos >= len) {
        errors.push(`Unclosed tag <${tagName}>`);
        break;
      }
      if (src[pos] === ">") {
        pos += 1;
        tagClosed = true;
        break;
      }
      if (src[pos] === "/" && src[pos + 1] === ">") {
        pos += 2;
        selfClosing = true;
        tagClosed = true;
        break;
      }

      // Parse attribute name
      const attrStart = pos;
      while (
        pos < len &&
        !isWhitespace(src[pos]) &&
        src[pos] !== "=" &&
        src[pos] !== ">" &&
        src[pos] !== "/"
      ) {
        pos += 1;
      }
      const attrName = src.slice(attrStart, pos);
      if (!XML_NAME_RE.test(attrName)) {
        errors.push(`Invalid attribute name "${attrName}" on <${tagName}>`);
        break;
      }
      if (seenAttrs.has(attrName)) {
        errors.push(`Duplicate attribute "${attrName}" on <${tagName}>`);
      }
      seenAttrs.add(attrName);

      while (pos < len && isWhitespace(src[pos])) {
        pos += 1;
      }
      if (pos >= len || src[pos] !== "=") {
        errors.push(`Missing '=' for attribute "${attrName}" on <${tagName}>`);
        break;
      }
      pos += 1;

      while (pos < len && isWhitespace(src[pos])) {
        pos += 1;
      }
      const quote = src[pos];
      if (quote !== '"' && quote !== "'") {
        errors.push(
          `Attribute "${attrName}" on <${tagName}> must have a quoted value`,
        );
        break;
      }
      pos += 1;

      const valStart = pos;
      const valEnd = src.indexOf(quote, pos);
      if (valEnd === -1) {
        errors.push(`Unclosed value for attribute "${attrName}" on <${tagName}>`);
        pos = len;
        break;
      }
      const attrValue = src.slice(valStart, valEnd);
      pos = valEnd + 1;

      if (attrValue.includes("<")) {
        errors.push(
          `Unescaped '<' in attribute "${attrName}" on <${tagName}>`,
        );
      }
      checkEntities(attrValue, `attribute "${attrName}" on <${tagName}>`, errors);
      checkAttributeSecurity(tagName, attrName, attrValue, errors);

      if (isRoot && rootCount === 1 && attrName === "xmlns") {
        rootXmlns = attrValue;
      }

      // XML requires whitespace (or tag end) between consecutive attributes.
      if (
        pos < len &&
        !isWhitespace(src[pos]) &&
        src[pos] !== ">" &&
        src[pos] !== "/"
      ) {
        errors.push(
          `Missing whitespace after attribute "${attrName}" on <${tagName}>`,
        );
        break;
      }
    }

    if (!tagClosed) {
      break;
    }

    if (!selfClosing) {
      stack.push(tagName);
      if (localTag === "style") {
        inStyleDepth += 1;
      }
    }
  }

  if (stack.length > 0) {
    errors.push(`Unclosed XML element(s): ${stack.join(", ")}`);
  }
  if (rootCount === 0) {
    errors.push("Missing root <svg> element");
  } else if (rootTagName !== "svg") {
    errors.push(`Root element must be <svg>, found <${rootTagName}>`);
  }
  if (rootCount >= 1 && rootXmlns !== SVG_XMLNS) {
    errors.push(
      `Root <svg> must declare xmlns="${SVG_XMLNS}"`,
    );
  }

  return {
    ok: errors.length === 0,
    errors,
    byteLength,
  };
}

export function validateSvgFragment(fragment: string): SanitizeResult {
  if (typeof fragment !== "string") {
    return {
      ok: false,
      errors: ["SVG fragment must be a string"],
      byteLength: 0,
    };
  }
  const byteLength = Buffer.byteLength(fragment, "utf8");
  if (byteLength === 0 || fragment.trim().length === 0) {
    return {
      ok: false,
      errors: ["SVG fragment is empty"],
      byteLength,
    };
  }
  const wrapped = `<svg xmlns="${SVG_XMLNS}">${fragment}</svg>`;
  const result = validateSvgXml(wrapped, {
    maxBytes: MAX_SVG_BYTES + Buffer.byteLength(`<svg xmlns="${SVG_XMLNS}"></svg>`, "utf8"),
  });
  return {
    ok: result.ok,
    errors: result.errors,
    byteLength,
  };
}

function isPngHeader(buf: Buffer): boolean {
  return (
    buf.byteLength >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  );
}

function isWebpHeader(buf: Buffer): boolean {
  return (
    buf.byteLength >= 12 &&
    buf[0] === 0x52 && // R
    buf[1] === 0x49 && // I
    buf[2] === 0x46 && // F
    buf[3] === 0x46 && // F
    buf[8] === 0x57 && // W
    buf[9] === 0x45 && // E
    buf[10] === 0x42 && // B
    buf[11] === 0x50 // P
  );
}

function isJpegHeader(buf: Buffer): boolean {
  return (
    buf.byteLength >= 3 &&
    buf[0] === 0xff &&
    buf[1] === 0xd8 &&
    buf[2] === 0xff
  );
}

export function validateRasterAsset(
  buffer: Buffer,
  ext: string,
): RasterValidationResult {
  const errors: string[] = [];
  const normalizedExt = ext.trim().replace(/^\./, "").toLowerCase();

  if (!Buffer.isBuffer(buffer) || buffer.byteLength === 0) {
    return { ok: false, errors: ["Raster asset buffer is empty"] };
  }

  if (buffer.byteLength > MAX_RASTER_BYTES) {
    errors.push(
      `Raster asset exceeds maximum 4 MiB limit (${buffer.byteLength} bytes > ${MAX_RASTER_BYTES} bytes)`,
    );
  }

  if (normalizedExt === "gif") {
    errors.push(
      "GIF raster assets are not supported; use animated WebP, PNG, JPEG, or SVG",
    );
    return { ok: false, errors };
  }

  let mime: "image/png" | "image/webp" | "image/jpeg" | undefined;

  if (normalizedExt === "png") {
    if (isPngHeader(buffer)) {
      mime = "image/png";
    } else {
      errors.push("File header does not match PNG magic bytes");
    }
  } else if (normalizedExt === "webp") {
    if (isWebpHeader(buffer)) {
      mime = "image/webp";
    } else {
      errors.push("File header does not match WebP RIFF/WEBP magic bytes");
    }
  } else if (normalizedExt === "jpg" || normalizedExt === "jpeg") {
    if (isJpegHeader(buffer)) {
      mime = "image/jpeg";
    } else {
      errors.push("File header does not match JPEG magic bytes");
    }
  } else {
    errors.push(
      `Unsupported raster extension ".${normalizedExt}"; allowed: png, webp, jpg, jpeg`,
    );
  }

  return errors.length === 0 ? { ok: true, mime, errors } : { ok: false, errors };
}

export function checkReadabilityGuard(
  recipe: ThemeRecipe,
): ReadabilityGuardResult {
  const chat = recipe.surfaces.chat;
  if (!chat.enabled || chat.mode !== "layered") {
    return { warnings: [], hasCenterChatLayers: false };
  }

  const centerFindings: string[] = [];

  for (const layer of chat.layers) {
    if (!layer.enabled || layer.opacity <= 0) {
      continue;
    }

    if (layer.type === "dotGrid") {
      if (layer.mask === "full" || layer.mask === "focus") {
        centerFindings.push(
          `Chat layer "${layer.name}" (dotGrid, mask="${layer.mask}") overlaps the central reading column`,
        );
      }
    } else if (layer.type === "silkRibbons") {
      if (!layer.region || layer.region === "full") {
        centerFindings.push(
          `Chat layer "${layer.name}" (silkRibbons, region="${layer.region ?? "full"}") crosses the central reading column`,
        );
      }
    } else if (layer.type === "orbitalAstrolabe") {
      if (layer.x >= 20 && layer.x <= 80 && layer.y >= 20 && layer.y <= 80) {
        centerFindings.push(
          `Chat layer "${layer.name}" (orbitalAstrolabe at ${layer.x}%, ${layer.y}%) overlaps the central reading column`,
        );
      }
    } else if (layer.type === "topographicContours") {
      if (!layer.region || layer.region === "full") {
        centerFindings.push(
          `Chat layer "${layer.name}" (topographicContours, region="${layer.region ?? "full"}") overlaps the central reading column`,
        );
      }
    } else if (layer.type === "architecturalScene") {
      centerFindings.push(
        `Chat layer "${layer.name}" (architecturalScene, sceneKind="${layer.sceneKind}") overlaps the central reading column`,
      );
    } else if (layer.type === "waterSurface") {
      centerFindings.push(
        `Chat layer "${layer.name}" (waterSurface, horizonY=${layer.horizonY}%) overlaps the central reading column`,
      );
    } else if (layer.type === "weatherAtmosphere") {
      const isFullZone = !layer.zone || layer.zone === "full";
      if (
        isFullZone &&
        ((layer.density > 45 && layer.opacity > 0.35) ||
          (layer.kind === "fogDrifts" && layer.opacity > 0.25))
      ) {
        centerFindings.push(
          `Chat layer "${layer.name}" (weatherAtmosphere, kind="${layer.kind}", density=${layer.density}, opacity=${layer.opacity}) is too dense over the central reading column`,
        );
      }
    }
  }

  const hasCenterChatLayers = centerFindings.length > 0;
  const warnings = chat.allowCenterChatLayers ? [] : centerFindings;

  return { warnings, hasCenterChatLayers };
}
