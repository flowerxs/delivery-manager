import {connection} from 'next/server';
export async function GET(){
 await connection();
 return Response.json({version:process.env.NEXT_PUBLIC_APP_VERSION??'local'},{headers:{'Cache-Control':'private, no-store, max-age=0','Vercel-CDN-Cache-Control':'no-store','CDN-Cache-Control':'no-store'}});
}
