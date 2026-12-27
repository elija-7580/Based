// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import {expect,test} from "vitest";
import {execFileSync} from "node:child_process";
import {mkdtempSync,realpathSync,rmSync,writeFileSync,existsSync,unlinkSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {CodingSessions} from "@based/brain";
import {SessionGit} from "../src/session-git.js";

test("isolated changes include staged, unstaged and new paths and cleanup refuses even ignored files",async()=>{
  const root=realpathSync(mkdtempSync(join(tmpdir(),"based-test-git-")));
  const git=(cwd:string,...args:string[])=>execFileSync("git",["-c","user.name=Test","-c","user.email=test@example.invalid","-c","core.hooksPath=/dev/null",...args],{cwd,encoding:"utf8"});
  const coding=new CodingSessions({roots:[root],agents:()=>[],connect:async()=>{throw Error();}});
  const sessions=new SessionGit(coding);
  try{
    git(root,"init","-q");
    writeFileSync(join(root,".gitignore"),"ignored\n");
    writeFileSync(join(root,"a"),"before\n");
    git(root,"add","-A");git(root,"commit","-qm","fixture");
    const {cwd}=await sessions.prepare(root);
    expect(cwd).not.toBe(root);
    await expect(sessions.cleanup(root)).rejects.toThrow("not created");
    writeFileSync(join(cwd,"ignored"),"valuable");
    await expect(sessions.cleanup(cwd)).rejects.toThrow("kept");
    unlinkSync(join(cwd,"ignored"));
    writeFileSync(join(cwd,"a"),"new\n");
    await expect(sessions.cleanup(cwd)).rejects.toThrow("kept");
    git(cwd,"add","a");
    await expect(sessions.cleanup(cwd)).rejects.toThrow("kept");
    writeFileSync(join(cwd,"another file"),"added\n");
    const before=git(cwd,"status","--porcelain");
    const changes=await sessions.changes(cwd);
    expect(changes.diff).toContain("-before");
    expect(changes.diff).toContain("+new");
    expect(changes.diff).toContain("+added");
    expect(git(cwd,"status","--porcelain")).toBe(before);
    git(cwd,"restore","--source=HEAD","--staged","--worktree","a");
    await expect(sessions.cleanup(cwd)).rejects.toThrow("kept");
    expect(existsSync(join(cwd,"another file"))).toBe(true);
    unlinkSync(join(cwd,"another file"));
    await sessions.cleanup(cwd);
    expect(existsSync(cwd)).toBe(false);
    expect(existsSync(join(root,"a"))).toBe(true);
  }finally{rmSync(root,{recursive:true});}
});
