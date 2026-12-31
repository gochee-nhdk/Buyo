import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PhotoBoothStudioControls } from './PhotoBoothStudioControls';
import { DEFAULT_BOOTH_DESIGN } from './photoBoothDesign';

const noop=()=>{};
const base:React.ComponentProps<typeof PhotoBoothStudioControls>={
  design:DEFAULT_BOOTH_DESIGN,onChange:noop,disabled:false,light:false,updating:false,
  countdown:3,onCountdown:noop,autoFlash:true,onAutoFlash:noop,flashLabel:'Flash màn hình',
};
const render=(props:Partial<typeof base>={})=>renderToStaticMarkup(<PhotoBoothStudioControls {...base} {...props}/>);
const button=(html:string,label:string)=>{
  const result=html.match(/<button\b[^>]*>/g)?.find(tag=>tag.includes(`aria-label="${label}"`));
  expect(result).toBeDefined();
  return result!;
};
describe('BuyoBooth customization controls',()=>{
  it('provides three shared accessible category tabs and selected layout',()=>{
    const html=render();
    expect(html).toContain('aria-label="Tùy chỉnh BuyoBooth"');
    expect(html.match(/role="tab"/g)).toHaveLength(3);
    expect(html).toContain('role="tablist"');
    expect(button(html,'3 ảnh dọc')).toContain('aria-pressed="true"');
    expect(button(html,'3 ảnh ngang')).not.toContain('disabled=""');
    expect(button(html,'6 ảnh Album')).not.toContain('disabled=""');
    expect(button(html,'3 giây đếm ngược')).toContain('aria-pressed="true"');
    expect(button(html,'Flash tự động BuyoBooth')).toContain('aria-pressed="true"');
  });
  it('provides separate accessible rail navigation and explicit physical white/gold colors',()=>{
    const html=render({light:true});
    expect(button(html,'Cuộn trái: Kiểu bố cục')).toContain('aria-controls=');
    expect(button(html,'Cuộn phải: Kiểu bố cục')).toContain('aria-controls=');
    expect(html).toContain('data-booth-horizontal-rail');
    expect(html).toContain('bg-[#ffffff]');
    expect(button(html,'Flash tự động BuyoBooth')).toContain('bg-[#ffcc00]');
    expect(button(html,'Flash tự động BuyoBooth')).toContain('text-[#302300]');
  });
  it('preserves same-count layout changes after capture but hides setup',()=>{
    const html=render({capturedCount:3});
    expect(button(html,'3 ảnh ngang')).not.toContain('disabled=""');
    for(const label of ['4 ảnh dọc','4 ảnh 2×2','6 ảnh 2×3','6 ảnh 3×2']) expect(html).not.toContain(`aria-label="${label}"`);
    expect(html).toContain('Chụp lại để đổi số ảnh');
    expect(html).not.toContain('giây đếm ngược');
    expect(html).not.toContain('Flash tự động BuyoBooth');
  });
  it('uses requested total rather than partial frame count and retains setup',()=>{
    const html=render({design:{...DEFAULT_BOOTH_DESIGN,layout:'grid-6'},lockedCount:6,partialCount:2,capturedCount:2});
    expect(html).toContain('2/6 ảnh đã chụp');
    expect(button(html,'6 ảnh 2×3')).toContain('aria-pressed="true"');
    expect(button(html,'6 ảnh 3×2')).not.toContain('disabled=""');
    for(const label of ['3 ảnh dọc','3 ảnh ngang','4 ảnh dọc','4 ảnh 2×2']) expect(html).not.toContain(`aria-label="${label}"`);
    expect(html).toContain('Chụp lại để đổi số ảnh');
    expect(button(html,'3 giây đếm ngược')).not.toContain('disabled=""');
    expect(button(html,'Flash tự động BuyoBooth')).not.toContain('disabled=""');
  });
  it('disables both navigation and all mutable choices during capture',()=>{
    const html=render({disabled:true});
    expect(html.match(/<button\b[^>]*>/g)?.every(tag=>tag.includes('disabled=""'))).toBe(true);
  });
});
