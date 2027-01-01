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
