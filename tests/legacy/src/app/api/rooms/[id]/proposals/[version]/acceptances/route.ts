import { handleProposal } from '../../../../../../../services/shared-agreement'
type Context = {params: Promise<{id:string;version:string}>}
export async function POST(request:Request,{params}:Context){
  const p=await params
  return handleProposal(request,p.id,'accept',p.version)
}
