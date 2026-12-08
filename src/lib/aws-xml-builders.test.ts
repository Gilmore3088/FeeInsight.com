// @vitest-environment node
import { execFileSync } from "node:child_process";
import { beforeAll, describe, expect, it } from "vitest";

// Node resolves the real AWS XML wrapper's distinct require/import exports. Since
// @aws-sdk/xml-builder 3.972.44 the wrapper builds and parses XML itself and no longer
// depends on fast-xml-parser, so the guard probes the wrapper the S3 client actually uses.
// No copied builder, Vite transform, network connection or large payload is involved.
function probe(mode: "CommonJS" | "ESM") {
  const loading = mode === "CommonJS"
    ? `const {createRequire}=await import('node:module'); const require=createRequire(process.cwd()+'/fixture.cjs');
       const lib=require('@aws-sdk/xml-builder'); const resolved=require.resolve('@aws-sdk/xml-builder');`
    : `const lib=await import('@aws-sdk/xml-builder'); const resolved=import.meta.resolve('@aws-sdk/xml-builder');`;
  const script = `${loading}
    const {XmlNode,XmlText,parseXML}=lib;
    const build=(attr,text)=>{const n=new XmlNode('root'); if(attr!==undefined) n.addAttribute('attr',attr);
      if(text!==undefined) n.addChildNode(new XmlText(text)); return n.toString();};
    const quoteValue='" fixture="value';
    const quoted=build(quoteValue);
    const commentValue='--><injected/><!--';
    const comment=build(undefined,commentValue);
    const cdataValue=']]><injected/><![CDATA[';
    const cdata=build(undefined,cdataValue);
    const normalValue='0 & < > "quoted"';
    const normal=build(normalValue,normalValue);
    const zero=new XmlNode('root').addChildNode(XmlNode.of('amount','0')).addChildNode(XmlNode.of('flag','false'))
      .addChildNode(new XmlNode('empty')).toString();
    console.log(JSON.stringify({resolved,quoteValue,quoted,quote:parseXML(quoted),commentValue,comment:parseXML(comment),
      cdataValue,cdata:parseXML(cdata),normalValue,normal:parseXML(normal),zero:parseXML(zero)}));`;
  return JSON.parse(execFileSync(process.execPath, ["--input-type=module", "--eval", script], {
    cwd: process.cwd(), encoding: "utf8", timeout: 10_000,
  }));
}

describe.each(["CommonJS", "ESM"] as const)("installed AWS XML builder %s safety", (mode) => {
  let result: ReturnType<typeof probe>;
  beforeAll(() => { result = probe(mode); });

  it("does not split an attribute on an embedded quote", () => {
    expect(result.resolved).toMatch(/@aws-sdk\/xml-builder\//);
    expect(result.quoted).not.toContain('" fixture="value"');
    expect(result.quote.root).toEqual({ attr: result.quoteValue });
  });
  it("keeps a comment delimiter payload as text", () => {
    expect(result.comment.root).toBe(result.commentValue);
  });
  it("keeps a CDATA delimiter payload as text", () => {
    expect(result.cdata.root).toBe(result.cdataValue);
  });
  it("preserves ordinary text and attribute escaping", () => {
    expect(result.normal.root).toEqual({ attr: result.normalValue, "#text": result.normalValue });
  });
  it("preserves financial zero, false and empty values", () => {
    expect(result.zero.root).toEqual({ amount: "0", flag: "false", empty: "" });
  });
});
