export async function updateData<T>(q:PromiseLike<{data:T|null;error:{message:string}|null}>):Promise<T|null> {
 const {data,error}=await q;if(error)throw new Error(error.message);return data;
}
