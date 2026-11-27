import { handleProposal } from '../../../../../services/shared-agreement'
type Context = {params: Promise<{id:string}>}
export async function GET(request:Request,{params}:Context){
  const p=await params
  return handleProposal(request,p.id,'read')
}
export async function PUT(request:Request,{params}:Context){
  return handleProposal(request,(await params).id,'toggle')
}
