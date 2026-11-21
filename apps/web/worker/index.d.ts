declare const worker: {
  fetch(request: Request, env: { GHOSTWATCH_API: string }): Promise<Response>
}
export default worker
