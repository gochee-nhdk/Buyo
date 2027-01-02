import { describe, expect, it, vi } from 'vitest';
import { useNoteStore } from './note-store';
import { noteService } from '../services/noteService';
import type { QuickNoteItem } from '../types/workspace';

describe('background creation of a missing note compartment',()=>{
  it('persists the new record without stealing a reversed mode or reopening a closed window',async()=>{
    const now=new Date().toISOString();
    const existing:QuickNoteItem={id:'existing',noteType:'note',title:'current',content:'<p>draft</p>',createdAt:now,updatedAt:now};
    const created:QuickNoteItem={id:'created',noteType:'checklist',title:'new',content:'<p><br></p>',checklistContent:'',createdAt:now,updatedAt:now};
    const previous=useNoteStore.getState();
    let resolveWrite!:(note:QuickNoteItem)=>void;
    const spy=vi.spyOn(noteService,'saveNote').mockImplementationOnce(()=>new Promise(resolve=>{resolveWrite=resolve}));
    try {
      useNoteStore.setState({notes:[existing],isOpen:true,activeNoteId:existing.id,activeTextNoteId:existing.id,activeChecklistId:null});
      const pending=useNoteStore.getState().createNote('checklist',undefined,undefined,false);
      // User reverses/closes before disk completes.
      useNoteStore.getState().selectNote(existing.id);
      useNoteStore.setState({isOpen:false});
      resolveWrite(created);
      await expect(pending).resolves.toEqual(created);
      const state=useNoteStore.getState();
      expect(state.notes.map(note=>note.id)).toEqual([created.id,existing.id]);
      expect(state.activeNoteId).toEqual(existing.id);
      expect(state.activeTextNoteId).toEqual(existing.id);
      expect(state.activeChecklistId).toBeNull();
      expect(state.isOpen).toBe(false);
    } finally { spy.mockRestore();useNoteStore.setState(previous); }
  });
});

describe('note opening with unavailable authoritative data',()=>{
  it('does not create a record or reopen after a rejected or cancelled read',async()=>{
    const previous=useNoteStore.getState();
    const create=vi.fn(async()=>{throw Error('must not create')});
    const read=vi.fn(async()=>false);
    try {
      useNoteStore.setState({notes:[],activeNoteId:null,activeTextNoteId:null,activeChecklistId:null,isOpen:false,loading:false,resolvingOpen:false,createNote:create,loadNotes:read});
      useNoteStore.getState().openNote();
      expect(useNoteStore.getState().isOpen).toBe(true);
      await vi.waitFor(()=>expect(useNoteStore.getState().resolvingOpen).toBe(false));
      expect(read).toHaveBeenCalledWith(expect.objectContaining({refresh:true}));
      expect(create).not.toHaveBeenCalled();
      let release!: (result:boolean)=>void;
      read.mockImplementationOnce(()=>new Promise(resolve=>{release=resolve}));
      useNoteStore.getState().openNote();
      await vi.waitFor(()=>expect(release).toBeTypeOf('function'));
      useNoteStore.getState().closeNote();
      release(true);
      await Promise.resolve();
      await vi.waitFor(()=>expect(useNoteStore.getState().resolvingOpen).toBe(false));
      expect(useNoteStore.getState().isOpen).toBe(false);
      expect(create).not.toHaveBeenCalled();
    } finally {useNoteStore.getState().closeNote();useNoteStore.setState(previous);}
  });
});

describe('explicit note creation ownership',()=>{
  const record=(id:string,noteType:'note'|'checklist'='note'):QuickNoteItem=>({
    id,noteType,title:id,content:noteType==='checklist'?'<p><br></p>':'<p>draft</p>',checklistContent:'',
    createdAt:'2027-01-02T00:00:00Z',updatedAt:'2027-01-02T00:00:00Z'
  });
  it('holds resolving state until the new record commits, then selects only that record',async()=>{
    const previous=useNoteStore.getState(),old=record('old'),created=record('created');
    let release!:(value:QuickNoteItem)=>void;
    const spy=vi.spyOn(noteService,'saveNote').mockImplementationOnce(()=>new Promise(resolve=>{release=resolve}));
    try{
      useNoteStore.setState({notes:[old],isOpen:true,resolvingOpen:false,requestedMode:null,activeNoteId:old.id,activeTextNoteId:old.id});
      const pending=useNoteStore.getState().createNote('note');
      expect(useNoteStore.getState()).toMatchObject({resolvingOpen:true,activeNoteId:old.id});
      release(created);await pending;
      expect(useNoteStore.getState()).toMatchObject({resolvingOpen:false,isOpen:true,activeNoteId:created.id,activeTextNoteId:created.id,requestedMode:'text'});
      expect(useNoteStore.getState().notes).toEqual([created,old]);
    }finally{spy.mockRestore();useNoteStore.getState().closeNote();useNoteStore.setState(previous);}
  });
  it('late explicit creation never reopens a closed note or overrides newer mode/selection',async()=>{
    const previous=useNoteStore.getState(),old=record('old'),todo=record('todo','checklist'),created=record('created');
    let release!:(value:QuickNoteItem)=>void;
    const spy=vi.spyOn(noteService,'saveNote').mockImplementation(()=>new Promise(resolve=>{release=resolve}));
    try{
      useNoteStore.setState({notes:[old,todo],isOpen:true,resolvingOpen:false,requestedMode:null,activeNoteId:old.id,activeTextNoteId:old.id,activeChecklistId:todo.id});
      const pending=useNoteStore.getState().createNote('note');
      useNoteStore.getState().selectNote(todo.id);
      release(created);await pending;
      expect(useNoteStore.getState()).toMatchObject({resolvingOpen:false,isOpen:true,activeNoteId:todo.id,activeChecklistId:todo.id});
      const next=record('next');
      const closing=useNoteStore.getState().createNote('note');useNoteStore.getState().closeNote();
      release(next);await closing;
      expect(useNoteStore.getState()).toMatchObject({resolvingOpen:false,isOpen:false,activeNoteId:todo.id});
      expect(useNoteStore.getState().notes.map(n=>n.id)).toContain(next.id);
    }finally{spy.mockRestore();useNoteStore.getState().closeNote();useNoteStore.setState(previous);}
  });
  it('a rejected creation restores the current owner and allows an explicit retry',async()=>{
    const previous=useNoteStore.getState(),old=record('old'),created=record('retry');
    const spy=vi.spyOn(noteService,'saveNote').mockRejectedValueOnce(new DOMException('quota','QuotaExceededError')).mockResolvedValueOnce(created);
    try{
      useNoteStore.setState({notes:[old],isOpen:true,resolvingOpen:false,requestedMode:null,activeNoteId:old.id,activeTextNoteId:old.id});
      await expect(useNoteStore.getState().createNote('note')).rejects.toThrow('quota');
      expect(useNoteStore.getState()).toMatchObject({resolvingOpen:false,isOpen:true,activeNoteId:old.id,notes:[old]});
      await useNoteStore.getState().createNote('note');
      expect(useNoteStore.getState()).toMatchObject({resolvingOpen:false,activeNoteId:created.id});
    }finally{spy.mockRestore();useNoteStore.getState().closeNote();useNoteStore.setState(previous);}
  });
  it('older completion cannot clear another pending create or switch its selected identity',async()=>{
    const previous=useNoteStore.getState(),old=record('old'),first=record('first'),second=record('second','checklist');
    const releases:Array<(value:QuickNoteItem)=>void>=[];
    const spy=vi.spyOn(noteService,'saveNote').mockImplementation(()=>new Promise(resolve=>{releases.push(resolve)}));
    try{
      useNoteStore.setState({notes:[old],isOpen:true,resolvingOpen:false,requestedMode:null,activeNoteId:old.id,activeTextNoteId:old.id,activeChecklistId:null});
      const a=useNoteStore.getState().createNote('note'),b=useNoteStore.getState().createNote('checklist');
      releases[0](first);await a;
      expect(useNoteStore.getState()).toMatchObject({resolvingOpen:true,activeNoteId:old.id});
      releases[1](second);await b;
      expect(useNoteStore.getState()).toMatchObject({resolvingOpen:false,activeNoteId:second.id,activeChecklistId:second.id,requestedMode:'checklist'});
      expect(useNoteStore.getState().notes.map(n=>n.id)).toEqual([second.id,first.id,old.id]);
    }finally{spy.mockRestore();useNoteStore.getState().closeNote();useNoteStore.setState(previous);}
  });
});
