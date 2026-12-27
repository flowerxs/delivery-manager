import {resolveRememberedDelysoftAddress,saveVerifiedDelysoftAddress} from "../../../utils/delysoft-address-memory";
import { callMisushiTool } from "../../../utils/misushi-mcp";
import { createClient } from "../../../utils/supabase/server";
import { SUPABASE_JWKS } from "../../../utils/supabase/jwks";
import { delysoftAddressParts, locateDelysoftAddress } from "../../../utils/delysoft-address";

export const maxDuration = 60;

const LOCAL = "MISUSHI_MVD";

type SearchResult = {
  sesion_id: string;
  busqueda_id: string;
  sugerencias: Array<{ placeId: string; label: string; detail: string }>;
};

type QuoteResult = {
  direccion: {
    label: string;
    latitude: number;
    longitude: number;
    approximate: boolean;
    quoteable: boolean;
    zone: { id: string; name: string; fee: number } | null;
  };
};

function textoValido(value: unknown, maxLength: number) {
  return typeof value === "string" && value.trim().length > 0 && value.length <= maxLength;
}

export async function POST(request: Request) {
  const authorization = request.headers.get("authorization");
  const accessToken = authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
  const supabase = await createClient(accessToken);
  const { data: auth, error: authError } = await supabase.auth.getClaims(accessToken, {
    jwks: SUPABASE_JWKS,
  });
  const userId = auth?.claims?.sub;
  if (typeof userId !== "string") {
    const error = process.env.NODE_ENV === "development"
      ? accessToken
        ? `Supabase no aceptó el token de sesión enviado por el navegador: ${authError?.message ?? "sin detalle"}`
        : "El navegador no envió un token de sesión al servidor."
      : "Iniciá sesión para buscar direcciones.";
    return Response.json({ error }, { status: 401 });
  }

  const {data:account,error:accountError}=await supabase.from("profiles").select("role").eq("id",userId).maybeSingle();
  if(accountError||!account)return Response.json({error:"No se pudieron comprobar tus permisos."},{status:503});
  if(account.role==="supervisor")return Response.json({error:"La supervisión es de solo lectura."},{status:403});

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("invalid body");
  } catch {
    return Response.json({ error: "La solicitud no es válida." }, { status: 400 });
  }

  try {
    let orderContext: {id:string;delivery_address:string}|null=null;
    if(body.orderId!==undefined){
      if(typeof body.orderId!=="string"||!(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i).test(body.orderId)||!textoValido(body.expectedAddress,500))return Response.json({error:"El pedido no es válido."},{status:400});
      const {data:profile,error:profileError}=await supabase.from("profiles").select("role").eq("id",userId).maybeSingle();
      if(profileError||!["admin","operations"].includes(profile?.role??""))return Response.json({error:"Solo el personal puede verificar pedidos."},{status:403});
      const {data:order,error:orderError}=await supabase.from("orders").select("id,delivery_address,status,fulfillment_type,deleted_at").eq("id",body.orderId).maybeSingle();
      if(orderError)return Response.json({error:"No se pudo consultar el pedido."},{status:503});
      if(!order)return Response.json({error:"El pedido ya no está disponible."},{status:404});
      if(order.delivery_address!==body.expectedAddress||order.deleted_at||order.fulfillment_type!=="delivery"||!["pending","preparing","ready"].includes(order.status))return Response.json({error:"El pedido cambió o ya tiene una vuelta. Actualizá antes de verificar."},{status:409});
      orderContext=order;
    }
    if (body.action === "resolve") {
      const query = typeof body.query === "string" ? body.query.trim() : "";
      if (query.length < 3 || query.length > 180) return Response.json({ error: "Escribí calle y número de puerta." }, { status: 400 });
      const budget = AbortSignal.timeout(45000);
      const search: { current: SearchResult | null } = { current: null };
      let quoteUnavailable = false;
      const call = async (name:string,args:Record<string,unknown>) => {
        const result = await callMisushiTool(name, args, budget).catch((error: unknown) => {
          if (name !== "cotizar_direccion_envios") throw error;
          quoteUnavailable = true;
          console.warn("[misushi-address] Coverage lookup failed during address resolution");
          return null;
        });
        if (name === "buscar_direccion_envios") search.current = result as SearchResult;
        return result;
      };
      // Approved release: use the tested catalogue and IDE support in every deployment.
      const support=await import("../../../utils/delysoft-address-support");
      let supportTrace:import("../../../utils/delysoft-address-support").AddressSupportTrace|undefined;
      const resolve:typeof locateDelysoftAddress=support?async(address,provider)=>{const result=await support.resolveSupportedAddress(address,provider,{signal:budget});supportTrace=result.trace;return result.point;}:locateDelysoftAddress;
      const remembered=orderContext?await resolveRememberedDelysoftAddress(supabase,query,call,resolve):null;
      const point=remembered?remembered.point:await resolve(query,call);
      if (point) return Response.json({ resolved: true, address: query, ...point, quoteable: true, ...(supportTrace?{addressSupport:supportTrace}:{}) }, { headers: { "Cache-Control": "no-store" } });
      const result = search.current ?? (supportTrace ? {sesion_id:"",busqueda_id:"",sugerencias:[]} : await callMisushiTool<SearchResult>("buscar_direccion_envios", { local: LOCAL, direccion: delysoftAddressParts(query)?.query ?? query }, budget));
      const explanations:Record<string,string>={ambiguous_street:"Hay más de una calle posible. Confirmá el nombre completo o una esquina.",missing_exact_door:"No se encontró la puerta exacta. Se conservan el apartamento y el BIS del ticket.",outside_coverage:"Se encontró la dirección, pero Misushi no confirmó una zona y tarifa de envío.",provider_unavailable:"Misushi no respondió a la consulta. El pedido se conserva; podés reintentar.",ide_unavailable:"No se pudo completar la comprobación de IDE. El pedido se conserva.",providers_disagree:"Los servicios devuelven ubicaciones distintas. Confirmá la dirección antes de usarla.",ide_only_no_shipping_quote:"IDE encontró la puerta, pero falta que Misushi confirme ubicación, zona y tarifa.",unconfirmed_provider_detail:"El detalle del mapa no confirma la misma calle y puerta.",ide_not_exact:"IDE no pudo confirmar una puerta exacta para esa calle.",unconfirmed_street:"Hace falta confirmar el nombre de la calle.",invalid_address:"Revisá que estén la calle y el número de puerta.",approximate:"El mapa devolvió una ubicación aproximada; no se guardó."};
      const resolutionMessage=supportTrace?explanations[supportTrace.reason]??"No se pudo confirmar una ubicación y tarifa seguras.":undefined;
      return Response.json({ resolved: false, quoteUnavailable, ...(supportTrace?{addressSupport:supportTrace,resolutionMessage}:{}), sessionId: result.sesion_id, searchId: result.busqueda_id, suggestions: result.sugerencias ?? [] }, { headers: { "Cache-Control": "no-store" } });
    }
    if (body.action === "search") {
      const query = typeof body.query === "string" ? body.query.trim() : "";
      if (query.length < 3 || query.length > 180) {
        return Response.json({ error: "Escribí al menos 3 caracteres." }, { status: 400 });
      }
      const result = await callMisushiTool<SearchResult>("buscar_direccion_envios", {
        local: LOCAL,
        direccion: delysoftAddressParts(query)?.query ?? query,
      });
      return Response.json(
        {
          sessionId: result.sesion_id,
          searchId: result.busqueda_id,
          suggestions: result.sugerencias ?? [],
        },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    if (body.action === "quote") {
      if (
        !textoValido(body.sessionId, 100) ||
        !textoValido(body.searchId, 100) ||
        !textoValido(body.placeId, 300)
      ) {
        return Response.json({ error: "Elegí una dirección de la lista." }, { status: 400 });
      }
      if (body.expectedQuery !== undefined && !textoValido(body.expectedQuery, 180)) {
        return Response.json({ error: "Escribí calle y número de puerta." }, { status: 400 });
      }
      if(orderContext&&typeof body.expectedQuery!=="string")return Response.json({error:"Indicá la calle y el número verificados."},{status:400});
      const originalDoor = orderContext && delysoftAddressParts(orderContext.delivery_address)?.number;
      if (originalDoor && originalDoor.endsWith(" bis") && typeof body.expectedQuery === "string"
        && delysoftAddressParts(body.expectedQuery)?.number !== originalDoor) {
        return Response.json({ error: "Conservá el número bis de la comanda. El número sin bis corresponde a otra puerta." }, { status: 422 });
      }
      const result = await callMisushiTool<QuoteResult>("cotizar_direccion_envios", {
        local: LOCAL,
        sesion_id: body.sessionId as string,
        busqueda_id: body.searchId as string,
        lugar_id: body.placeId as string,
      });
      const address = result.direccion;
      if (!address || address.approximate) {
        return Response.json(
          { error: "La ubicación es aproximada. Elegí una dirección más precisa." },
          { status: 422 },
        );
      }
      const sameDoor=(await import("../../../utils/delysoft-address-support")).sameSupportedDoor;
      if (typeof body.expectedQuery === "string" && (typeof address.label !== "string" || !sameDoor(body.expectedQuery, address.label))) {
        return Response.json(
          { error: "El mapa devolvió otra calle o puerta. Revisá el ticket y escribí la dirección exacta antes de guardar." },
          { status: 422 },
        );
      }
      if(orderContext){
        if(address.approximate!==false||address.quoteable!==true||!address.zone
          ||!Number.isFinite(address.latitude)||!Number.isFinite(address.longitude)
          ||address.latitude< -35.1||address.latitude> -34.5||address.longitude< -56.6||address.longitude> -55.7
          ||!Number.isFinite(address.zone.fee)||address.zone.fee<0||address.zone.fee>10000)return Response.json({error:"Elegí una dirección precisa dentro de la cobertura de Misushi."},{status:422});
        await saveVerifiedDelysoftAddress(supabase,orderContext.id,orderContext.delivery_address,{latitude:address.latitude,longitude:address.longitude,zone:address.zone},address.label);
      }
      return Response.json(
        {
          saved:Boolean(orderContext),
          address: address.label,
          latitude: address.latitude,
          longitude: address.longitude,
          quoteable: address.quoteable,
          zone: address.zone,
        },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    return Response.json({ error: "La operación solicitada no es válida." }, { status: 400 });
  } catch (error) {
    const detail = error instanceof Error ? error.message : "Error desconocido.";
    console.error("[misushi-address] Falló la consulta MCP:", detail);
    return Response.json(
      {
        error: process.env.NODE_ENV === "development"
          ? `No se pudo consultar Misushi: ${detail}`
          : body.action === "quote"
            ? "La dirección se encontró. Misushi no pudo confirmar la cobertura y la tarifa. Reintentá en unos minutos."
            : "El servicio de direcciones de Misushi no respondió. Reintentá con los mismos datos.",
      },
      { status: 502 },
    );
  }
}
