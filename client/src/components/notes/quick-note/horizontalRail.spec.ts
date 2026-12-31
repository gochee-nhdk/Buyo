import { describe, expect, it } from 'vitest';
import { horizontalWheelTarget, railEdges, railPageTarget, railRevealTarget } from './horizontalRail';
const geometry={left:100,viewport:300,content:900};
const wheel=(deltaY:number,extra:Partial<Parameters<typeof horizontalWheelTarget>[0]>={})=>({deltaY,deltaX:0,deltaMode:0,...extra});
describe('horizontal studio rails',()=>{
  it('maps vertical pixel, line and page wheel input to bounded horizontal movement',()=>{
    expect(horizontalWheelTarget(wheel(50),geometry)).toBe(150);
    expect(horizontalWheelTarget(wheel(-80),geometry)).toBe(20);
    expect(horizontalWheelTarget(wheel(3,{deltaMode:1}),geometry)).toBe(148);
    expect(horizontalWheelTarget(wheel(1,{deltaMode:2}),geometry)).toBe(400);
    expect(horizontalWheelTarget(wheel(999),geometry)).toBe(600);
    expect(horizontalWheelTarget(wheel(-999),geometry)).toBe(0);
  });
  it('does not capture browser zoom, native horizontal/shift wheel or outward edge input',()=>{
    for(const flags of [{ctrlKey:true},{metaKey:true},{shiftKey:true},{deltaX:10},{deltaX:-1}]) {
      expect(horizontalWheelTarget(wheel(100,flags),geometry)).toBeNull();
    }
    expect(horizontalWheelTarget(wheel(-10),{...geometry,left:0})).toBeNull();
    expect(horizontalWheelTarget(wheel(10),{...geometry,left:600})).toBeNull();
    expect(horizontalWheelTarget(wheel(10),{left:0,viewport:300,content:299})).toBeNull();
    expect(horizontalWheelTarget(wheel(0),geometry)).toBeNull();
  });
  it('reveals a selected card completely with focus-ring spacing, leaves visible cards still',()=>{
    expect(railRevealTarget(geometry,150,90)).toBeNull();
    expect(railRevealTarget(geometry,90,80)).toBe(84);
    expect(railRevealTarget(geometry,370,90)).toBe(166);
    expect(railRevealTarget({...geometry,left:500},810,90)).toBe(600);
    expect(railRevealTarget({left:0,viewport:300,content:300},90,80)).toBeNull();
  });
  it('reports independent end affordances and bounded page targets',()=>{
    expect(railEdges({left:0,viewport:300,content:900})).toEqual({overflow:true,before:false,after:true});
    expect(railEdges({...geometry,left:600})).toEqual({overflow:true,before:true,after:false});
    expect(railEdges({left:0,viewport:300,content:300})).toEqual({overflow:false,before:false,after:false});
    expect(railPageTarget(geometry,1)).toBe(334);
    expect(railPageTarget(geometry,-1)).toBe(0);
    expect(railPageTarget(geometry,1,[0,100,200,300,400,500,600])).toBe(300);
  });
});
