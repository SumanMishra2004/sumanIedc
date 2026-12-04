"use client"
import { useEffect,useState } from "react"
import { Input } from "@/components/ui/input"
export function IndividualOwnerPicker({facultyOnly,value,onChange}:{facultyOnly:boolean;value:string;onChange:(id:string)=>void}){
  const [query,setQuery]=useState(""),[users,setUsers]=useState<{id:string;name:string;email:string;role:string}[]>([])
  useEffect(()=>{const controller=new AbortController()
    Promise.all((facultyOnly?["FACULTY"]:["FACULTY","STUDENT"]).map(async role=>{
      const res=await fetch("/api/users?"+new URLSearchParams({role,search:query}),{signal:controller.signal})
      if(!res.ok) throw new Error()
      return (await res.json()).users
    })).then(rows=>setUsers(rows.flat())).catch(()=>{})
    return ()=>controller.abort()
  },[query,facultyOnly])
  return <div className="grid gap-2"><label>Find owner<Input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Name or email"/></label>
    <label>Record owner<select required className="block w-full rounded border bg-background p-2" value={value} onChange={e=>onChange(e.target.value)}><option value="">Select owner</option>{users.map(u=><option key={u.id} value={u.id}>{u.name} · {u.email} · {u.role}</option>)}</select></label></div>
}
