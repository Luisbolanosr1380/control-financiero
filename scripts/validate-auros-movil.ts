/**
 * AUROS MÓVIL PARA GERENCIA (049) — validador.
 *
 *  A. Puro: inicio del teléfono por usuario, sesión vencida por días sin uso, destinatarios (nombre, equipo, ambiguo,
 *     externo), enlace interno, tarjetas de cifras, texto para voz, «Ver detalle» y el bloque del prompt del canal.
 *  B. Estático: `prepararMensaje` no puede enviar ni escribir; la ruta de envío valida la sesión y delega en el único
 *     módulo que envía; el chat solo entrega la herramienta en el teléfono y con permiso; el audio no se guarda.
 *  C. Contra HIT (necesita la migración 049 aplicada): `prepararMensaje` no deja ningún registro ni correo; el envío
 *     rechaza sin sesión, sin permiso y con destinatario externo; un envío válido queda registrado, con su aviso en la
 *     plataforma y el correo (simulado: CORREO_MOCK) con «responder a» el remitente; límite diario. Todo con usuarios
 *     ficticios (prefijo aur-movil-) y limpiado al final.
 *  D. `--modelo`: el modelo real con el prompt del teléfono — respuesta corta con tarjeta, y «mandale a…» termina en
 *     un borrador (nunca en un envío). No escribe en la base.
 *
 * Uso: npx tsx --conditions=react-server scripts/validate-auros-movil.ts hit [--modelo] [--solo-limpiar]
 */
import fs from 'node:fs';
import { soloHit } from './_solo-hit';

const base = soloHit('validate-auros-movil.ts', process.argv[2]);   // escribe: solo HIT, pedido explícito (scripts/_solo-hit.ts)
process.env.CORREO_MOCK = '1';                                       // ningún correo real sale de un validador
const CON_MODELO = process.argv.includes('--modelo');
const SOLO_LIMPIAR = process.argv.includes('--solo-limpiar');

let pass = 0, fail = 0, pend = 0;
const ok = (c: boolean, m: string) => { if (c) { pass++; console.log(`  🟢 ${m}`); } else { fail++; console.log(`  🔴 ${m}`); } };
const pendiente = (m: string) => { pend++; console.log(`  ⏸  ${m}`); };
const fin = () => { console.log(`\n== ${pass} 🟢 / ${fail} 🔴${pend ? ` / ${pend} ⏸ sin correr` : ''} ==\n`); process.exit(fail || pend ? 1 : 0); };
const leer = (p: string) => fs.readFileSync(p, 'utf8');
const sinComentarios = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

const DOMINIO = '@ejemplo.test';
const PREFIJO = 'aur-movil-';
const correo = (n: string) => `${PREFIJO}${n}${DOMINIO}`;

(async () => {
  console.log(`\nBase: ${base.toUpperCase()}`);
  const { supabase } = await import('../src/lib/supabase/client');
  const sb = supabase()!;

  const limpiar = async () => {
    await sb.from('auros_mensaje').delete().like('remitente_email', `${PREFIJO}%${DOMINIO}`);
    await sb.from('usuario_ajustes').delete().like('email', `${PREFIJO}%${DOMINIO}`);
  };
  if (SOLO_LIMPIAR) { await limpiar(); console.log('Limpieza hecha.'); process.exit(0); }

  /* ───────────── A. Puro ───────────── */
  console.log('\nA. Lógica pura');
  const S = await import('../src/lib/movil/secciones');
  const R = await import('../src/lib/auros/mensajes-reglas');
  const M = await import('../src/lib/movil/respuesta');
  const V = await import('../src/lib/movil/voz');

  ok(S.inicioMovilDe('lectura', 'auros') === 'auros' && S.inicioMovilDe('contador', 'auros') === 'auros' && S.inicioMovilDe('contador', 'menu') === 'captura' && S.inicioMovilDe('admin', 'resumen') === 'resumen',
    'inicio del teléfono: «auros» lleva al chat, «resumen» al resumen y «menu» deja el inicio del rol');
  ok(S.inicioMovilDe('auxiliar', 'auros') === 'captura' && S.inicioMovilDe('cobranza', 'auros') === S.homeMovil('cobranza') && S.inicioMovilDe(null, 'auros') === null,
    'la preferencia no da acceso: un rol sin Auros que la tenga cae en el inicio de su rol');
  ok(S.chatPantallaCompleta('lectura', 'auros') && !S.chatPantallaCompleta('lectura', 'menu') && !S.chatPantallaCompleta('auxiliar', 'auros'),
    'chat a pantalla completa solo para quien eligió «auros» y tiene Auros');
  const DIA = 86_400_000, AHORA = Date.UTC(2026, 11, 19, 18);
  ok(!S.sesionMovilVencida(null, AHORA) && !S.sesionMovilVencida(AHORA - (S.DIAS_SIN_USO_MOVIL - 1) * DIA, AHORA) && S.sesionMovilVencida(AHORA - (S.DIAS_SIN_USO_MOVIL + 1) * DIA, AHORA) && !S.sesionMovilVencida(Number('x'), AHORA),
    `sesión del teléfono: vence a los ${S.DIAS_SIN_USO_MOVIL} días sin uso; sin marca previa no vence`);
  ok(S.SUGERENCIAS_MOVIL.length >= 4 && S.SUGERENCIAS_MOVIL.length <= 6 && ['¿Cómo vamos hoy?', '¿Cuánto tengo por cobrar?', '¿Cuánto facturamos esta semana contra la pasada?', '¿Qué está atrasado de facturar?'].every(q => (S.SUGERENCIAS_MOVIL as readonly string[]).includes(q)),
    `pantalla vacía: ${S.SUGERENCIAS_MOVIL.length} sugerencias, con las cuatro del brief`);

  const DIR: Array<{ id: string; nombre: string; email: string; rol: 'admin' | 'contador' | 'lectura' | 'cobranza' | 'auxiliar' }> = [
    { id: 'u_rob', nombre: 'AURM Roberto Prueba', email: correo('roberto'), rol: 'contador' },
    { id: 'u_and', nombre: 'AURM Andrea Ejemplo', email: correo('andrea'), rol: 'admin' },
    { id: 'u_an2', nombre: 'AURM Andrés Muestra', email: correo('andres'), rol: 'lectura' },
    { id: 'u_co1', nombre: 'AURM Cobros Uno', email: correo('cobros1'), rol: 'cobranza' },
    { id: 'u_co2', nombre: 'AURM Cobradora Dos', email: correo('cobros2'), rol: 'cobranza' },
  ];
  const r1 = R.resolverDestinatarios(['roberto', 'Andrea'], DIR);
  ok(r1.ok && r1.destinatarios.map(d => d.id).join() === 'u_rob,u_and', 'destinatarios por nombre: «roberto» y «Andrea» → una persona cada uno (sin acentos ni mayúsculas)');
  const r2 = R.resolverDestinatarios(["And"], DIR);
  ok(!r2.ok && r2.motivo === 'destinatario_ambiguo' && r2.opciones?.length === 2, 'nombre ambiguo («And») → no arma nada y devuelve las opciones para preguntar cuál');
  const r3 = R.resolverDestinatarios(['cobros'], DIR);
  ok(r3.ok && r3.destinatarios.map(d => d.id).sort().join() === 'u_co1,u_co2', '«cobros» → todos los usuarios activos con rol cobranza');
  const r4 = R.resolverDestinatarios(['cliente@otra-empresa.com'], DIR), r5 = R.resolverDestinatarios(['Zutano'], DIR), r6 = R.resolverDestinatarios([correo('roberto')], DIR);
  ok(!r4.ok && r4.motivo === 'destinatario_externo' && !r5.ok && r5.motivo === 'destinatario_no_encontrado' && r6.ok, 'dirección externa → rechazo; nombre desconocido → no encontrado; el correo de un usuario interno sí vale');
  ok(!R.resolverDestinatarios([], DIR).ok && !R.resolverDestinatarios(['contabilidad'], DIR.filter(d => d.rol !== 'contador')).ok, 'sin destinatarios o equipo sin usuarios → rechazo');
  ok(R.urlInterna('/facturacion/abc') === '/facturacion/abc' && R.urlInterna('https://malo.example/x') === null && R.urlInterna('//malo.example') === null && R.urlInterna('javascript:alert(1)') === null,
    'el enlace del contexto solo puede ser una ruta interna');
  const mail = R.armarCorreo({ remitenteNombre: 'AURM <b>Roberto</b>', asunto: 'A', cuerpo: 'Hola <script>x</script>', contexto: { texto: 'factura 1 · Q10.00', url: '/facturacion/1' }, urlBase: 'https://ejemplo.test/', nombreApp: 'App' });
  ok(!/<script>/.test(mail.html) && /&lt;script&gt;/.test(mail.html) && mail.html.includes('https://ejemplo.test/facturacion/1') && /Respondé este correo/.test(mail.texto), 'correo: el texto va escapado, el contexto con su enlace y la nota de «respondé este correo»');

  const p1 = M.partirRespuesta('[[cifra|Por cobrar|Q120,500.00|14 facturas · con IVA]]\n[[cifra|Vencido|Q30,000.00]]\nLo más viejo es de octubre.');
  ok(p1.tarjetas.length === 2 && p1.tarjetas[0].valor === 'Q120,500.00' && p1.tarjetas[0].nota === '14 facturas · con IVA' && p1.texto === 'Lo más viejo es de octubre.', 'tarjetas: cada [[cifra|…]] sale del texto y queda como tarjeta');
  const p2 = M.partirRespuesta(Array.from({ length: 6 }, (_, i) => `[[cifra|C${i}|Q${i}.00]]`).join('\n'));
  ok(p2.tarjetas.length === M.MAX_TARJETAS && /C5/.test(p2.texto) && !/\[\[/.test(p2.texto), `más de ${M.MAX_TARJETAS} cifras: las que sobran quedan como texto, sin perder el dato ni mostrar corchetes`);
  const voz = M.textoParaVoz('[[cifra|Por cobrar|Q120,500.00|con IVA]]\n**Ojo:** el [detalle](/x) está en `cobros`.');
  ok(/Por cobrar: 120,500\.00 quetzales, con IVA\./.test(voz) && !/[*`\[\]]/.test(voz), 'voz: lee la tarjeta como «etiqueta: valor quetzales» y el texto sin Markdown');
  ok(M.detalleDe(['getKPIs', 'getPendientesCobro'], 'lectura')?.href === '/m/resumen/cobrar' && M.detalleDe(['flujoProyectado'], 'lectura') === null && M.detalleDe(['flujoProyectado'], 'admin')?.href === '/m/resumen/flujo' && M.detalleDe(['buscarAyuda'], 'admin') === null,
    '«Ver detalle» sale de la herramienta usada y respeta el rol (lectura no ve el flujo)');
  const { aiTools } = await import('../src/lib/ai/tools');
  const huerfanas = Object.keys(M.DETALLE_POR_HERRAMIENTA).filter(h => !(h in aiTools));
  ok(huerfanas.length === 0, `cada herramienta del mapa de «Ver detalle» existe${huerfanas.length ? ' — NO EXISTEN: ' + huerfanas.join(', ') : ''}`);
  const rutas = [...new Set(Object.values(M.DETALLE_POR_HERRAMIENTA).map(d => d.href))];
  const sinPantalla = rutas.filter(r => !fs.existsSync(`src/app/${r.startsWith('/m/') ? '(movil)' : '(app)'}${r}/page.tsx`));
  ok(sinPantalla.length === 0, `cada «Ver detalle» apunta a una pantalla que existe (${rutas.length} rutas)${sinPantalla.length ? ' — FALTAN: ' + sinPantalla.join(', ') : ''}`);
  ok(V.unirDictado('Hola', '  ¿cómo   vamos? ') === 'Hola ¿cómo vamos?' && V.unirDictado('', '"hola"') === 'hola' && V.unirDictado('x', '') === 'x', 'dictado: el texto se suma a lo ya escrito, limpio');

  const P = await import('../src/lib/ai/system-prompt');
  const hoy = P.hoyGuatemala();
  const pEsc = P.buildSystemPrompt(hoy, ''), pMov = P.buildSystemPrompt(hoy, '', { canal: 'movil' }), pEnv = P.buildSystemPrompt(hoy, '', { canal: 'movil', puedeEnviar: true });
  ok(pEsc === P.buildSystemPrompt(hoy, '', { canal: 'escritorio', puedeEnviar: true }) && !/CANAL: TELÉFONO|prepararMensaje/.test(pEsc), 'escritorio: el prompt es el de siempre (sin canal ni mensajes)');
  ok(pMov.startsWith(pEsc) && /máximo ~80 palabras/.test(pMov) && /\[\[cifra\|/.test(pMov) && !/llamá prepararMensaje/.test(pMov) && /no tiene habilitado enviar/.test(pMov), 'teléfono sin permiso: respuestas cortas, tarjetas, y dice que no puede enviar');
  ok(/llamá prepararMensaje/.test(pEnv) && /vos NUNCA enviás/.test(pEnv) && /usuarios internos/.test(pEnv), 'teléfono con permiso: prepararMensaje solo arma el borrador; solo usuarios internos');

  /* ───────────── B. Estático ───────────── */
  console.log('\nB. Estático');
  const tool = sinComentarios(leer('src/lib/ai/tools-mensajes.ts'));
  ok(!/auros\/mensajes['"]|correo\/resend|supabase|enviarCorreo|enviarMensajeAuros|\.insert\(|\.upsert\(|\.update\(|\.delete\(|fetch\(/.test(tool),
    'prepararMensaje no importa el módulo que envía, ni el de correo, ni la base, y no hace ningún pedido de red');
  const rutaEnvio = sinComentarios(leer('src/app/api/auros/mensajes/route.ts'));
  ok(/await getSesion\(\)/.test(rutaEnvio) && /enviarMensajeAuros\(s\.userId \? \{[^}]*\} : null, pedido\)/.test(rutaEnvio) && !/enviarCorreo|\.insert\(/.test(rutaEnvio), 'la ruta de envío toma la sesión del servidor y delega en enviarMensajeAuros (no envía por su cuenta)');
  const nucleo = sinComentarios(leer('src/lib/auros/mensajes.ts'));
  const iSesion = nucleo.indexOf("rechazo(401, 'sin_sesion')"), iPermiso = nucleo.indexOf('ajustes.aurosEnviar'), iExterno = nucleo.indexOf("'destinatario_externo'"), iInsert = nucleo.indexOf(".from('auros_mensaje')\n    .insert("), iCorreo = nucleo.indexOf('await enviarCorreo(');
  ok(iSesion > 0 && iSesion < iPermiso && iPermiso < iExterno && iExterno < iInsert && iInsert < iCorreo, 'enviarMensajeAuros: sesión → permiso → destinatarios internos → registro → correo, en ese orden');
  const quienEnvia = ['src/app', 'src/lib', 'src/components'].flatMap(d => fs.readdirSync(d, { recursive: true }).map(f => `${d}/${f}`)).filter(f => /\.tsx?$/.test(f) && /enviarMensajeAuros\(/.test(sinComentarios(leer(f))));
  ok(quienEnvia.sort().join() === 'src/app/api/auros/mensajes/route.ts,src/lib/auros/mensajes.ts', `enviarMensajeAuros se llama desde un solo lugar: la ruta del botón «Enviar»${quienEnvia.length !== 2 ? ' — ' + quienEnvia.join(', ') : ''}`);
  const chat = sinComentarios(leer('src/app/api/ai/chat/route.ts'));
  ok(/const puedeEnviar = canal === 'movil' && \(await getAjustesUsuario\(email\)\)\.aurosEnviar;/.test(chat) && /puedeEnviar\s*\? \{ \.\.\.aiTools, \.\.\.toolsMensajes\(/.test(chat) && !/enviarMensajeAuros|auros\/mensajes'/.test(chat),
    'el chat entrega prepararMensaje solo en el teléfono y con el permiso auros_enviar; la ruta del chat no puede enviar');
  ok(!/canal/.test(leer('src/components/shell/ai-panel.tsx')) && /canal: 'movil'/.test(leer('src/components/movil/auros-movil.tsx')), 'escritorio no manda canal (sigue igual); el teléfono manda canal «movil»');
  const tarjeta = leer('src/components/movil/tarjeta-borrador.tsx');
  ok(/fetch\('\/api\/auros\/mensajes'/.test(tarjeta) && /para: borrador\.para\.map\(p => p\.id\)/.test(tarjeta) && />Cancelar</.test(tarjeta) && /'Enviar'/.test(tarjeta), 'la tarjeta del borrador tiene «Enviar» y «Cancelar», y manda ids de usuarios (no direcciones)');
  const trans = sinComentarios(leer('src/app/api/ai/transcribir/route.ts'));
  ok(/await getSesion\(\)/.test(trans) && /tienePermiso\(rol, 'aurosChat'\)/.test(trans) && !/supabase|storage|writeFile|subirAdjunto|\.insert\(/i.test(trans), 'transcripción: exige sesión y Auros, y no guarda el audio en ningún lado');
  const hookVoz = leer('src/components/movil/use-voz.ts');
  ok(/webkitSpeechRecognition/.test(hookVoz) && /MediaRecorder/.test(hookVoz) && /\/api\/ai\/transcribir/.test(hookVoz) && /speechSynthesis/.test(hookVoz) && !/chat\.enviar|\/api\/ai\/chat/.test(hookVoz),
    'voz: dictado del navegador, grabación de respaldo y lectura en voz alta; el dictado nunca envía solo');
  const mw = leer('src/middleware.ts');
  ok(/sesionMovilVencida\(/.test(mw) && /COOKIE_USO_MOVIL/.test(mw) && !/\b14\b/.test(mw), 'el middleware usa la constante de días sin uso (no un número suelto)');
  const mig = leer('supabase/migrations/049_auros_movil_gerencia.sql');
  ok(/inicio_movil\s+text not null default 'menu' check \(inicio_movil in \('auros', 'resumen', 'menu'\)\)/.test(mig) && /auros_enviar\s+boolean not null default false/.test(mig)
    && (mig.match(/enable row level security/g) ?? []).length === 3 && (mig.match(/revoke all on \w+ from anon, authenticated/g) ?? []).length === 3 && !/\bdrop\b|\btruncate\b/i.test(sinComentarios(mig).replace(/--.*$/gm, '')),
    '049: inicio_movil con su CHECK, auros_enviar apagado por defecto, las tres tablas con RLS y solo service_role, sin drop');
  ok(/start_url: '\/m'/.test(leer('src/app/manifest.ts')), 'la app instalada sigue abriendo en /m (que ahora respeta la preferencia del usuario)');

  /* ───────────── C. Contra HIT ───────────── */
  console.log('\nC. Envío y registro en HIT (usuarios ficticios, correo simulado)');
  const { error: eTabla } = await sb.from('auros_mensaje').select('id').limit(1);   // sin head: un HEAD a una tabla que no existe no trae el error
  const { error: eAjustes } = await sb.from('usuario_ajustes').select('email').limit(1);
  const A = await import('../src/lib/db/usuario-ajustes');
  if (eTabla || eAjustes) {
    ok(A.faltaTabla(eTabla ?? eAjustes), `sin la 049 la app lo reconoce como «falta la tabla» (${(eTabla ?? eAjustes)!.message.slice(0, 60)})`);
    const aj = await A.getAjustesUsuario(correo('roberto'));
    ok(aj.inicioMovil === 'menu' && aj.aurosEnviar === false, 'sin la 049: todos arrancan como siempre y nadie puede enviar');
    const { enviarMensajeAuros } = await import('../src/lib/auros/mensajes');
    const r = await enviarMensajeAuros({ email: correo('roberto'), nombre: 'AURM Roberto Prueba', rol: 'admin' }, { para: ['u_and'], asunto: 'a', cuerpo: 'b' }, { directorio: DIR });
    ok(!r.ok && r.estado === 403, 'sin la 049: enviar se rechaza (sin permiso)');
    for (const m of ['prepararMensaje no deja registro ni correo', 'rechazo sin sesión / sin permiso / destinatario externo contra la base', 'el envío válido queda registrado con su aviso', 'límite diario'])
      pendiente(`${m} — falta aplicar la migración 049 en HIT`);
  } else {
    await limpiar();
    const { ultimosMock } = await import('../src/lib/correo/resend');
    const { enviarMensajeAuros, mensajesSinLeer, mensajesRecibidos, marcarMensajesLeidos, registroDeMensajes } = await import('../src/lib/auros/mensajes');
    const { toolsMensajes } = await import('../src/lib/ai/tools-mensajes');
    const contar = async () => (await sb.from('auros_mensaje').select('id', { count: 'exact', head: true })).count ?? 0;
    const antes = await contar();
    ultimosMock.length = 0;

    // 1. La herramienta del modelo
    const t = toolsMensajes({ remitenteNombre: 'AURM Roberto Prueba', directorio: async () => DIR }).prepararMensaje;
    const correr = (a: unknown) => t.execute(t.parameters.parse(a), { toolCallId: 'x', messages: [] }) as unknown as Promise<Record<string, unknown>>;
    const b1 = await correr({ para: ['Roberto', 'Andrea'], asunto: 'Facturado del mes', cuerpo: '¿Por qué solo llevamos esto facturado?', adjuntar_contexto: { nota: 'Facturado del mes: Q1,000.00 sin IVA' } });
    const borr = b1.borrador as { para: Array<{ id: string; nombre: string }>; contexto: { texto: string } | null } | undefined;
    ok(b1.ok === true && b1.enviado === false && borr?.para.length === 2 && borr.contexto?.texto === 'Facturado del mes: Q1,000.00 sin IVA' && !JSON.stringify(b1).includes(DOMINIO),
      'prepararMensaje arma el borrador (destinatarios, asunto, texto, contexto) y no le muestra direcciones al modelo');
    const b2 = await correr({ para: ["And"], asunto: 'x', cuerpo: 'y' }), b3 = await correr({ para: ['alguien@afuera.com'], asunto: 'x', cuerpo: 'y' });
    ok(b2.ok === false && b2.motivo === 'destinatario_ambiguo' && b3.ok === false && b3.motivo === 'destinatario_externo', 'prepararMensaje: ambiguo → pregunta cuál; dirección externa → no hay borrador');
    const b4 = await correr({ para: ['Roberto'], asunto: 'x', cuerpo: 'y', adjuntar_contexto: { factura: 'AURM-NO-EXISTE-000' } });
    ok(b4.ok === true && typeof b4.aviso === 'string' && (b4.borrador as { contexto: unknown }).contexto === null, 'prepararMensaje con una factura que no existe: borrador sin contexto y aviso (no inventa datos)');
    ok(await contar() === antes && ultimosMock.length === 0, 'prepararMensaje NO envía: ningún registro nuevo en auros_mensaje y ningún correo');

    // 2. Rechazos del envío
    const REM = { email: correo('roberto'), nombre: 'AURM Roberto Prueba', rol: 'contador' as const };
    const PED = { para: ['u_and'], asunto: 'Facturado del mes', cuerpo: '¿Por qué solo llevamos esto facturado?', contexto: { texto: 'Facturado del mes: Q1,000.00 sin IVA', url: '/facturacion' } };
    const x1 = await enviarMensajeAuros(null, PED, { directorio: DIR });
    const x2 = await enviarMensajeAuros({ ...REM, rol: null }, PED, { directorio: DIR });
    ok(!x1.ok && x1.estado === 401 && !x2.ok && x2.estado === 401, 'enviar sin sesión (o sin rol en esta empresa) → 401');
    const x3 = await enviarMensajeAuros(REM, PED, { directorio: DIR });
    ok(!x3.ok && x3.estado === 403 && x3.motivo === 'sin_permiso', 'enviar sin el permiso auros_enviar → 403');
    await A.guardarAjustesUsuario(REM.email, { inicioMovil: 'auros', aurosEnviar: true }, correo('admin'));
    await A.guardarAjustesUsuario(correo('auxiliar'), { inicioMovil: 'menu', aurosEnviar: true }, correo('admin'));
    const aj = await A.getAjustesUsuario(REM.email);
    ok(aj.inicioMovil === 'auros' && aj.aurosEnviar === true && (await A.getAjustesUsuario(correo('nadie'))).aurosEnviar === false, 'ajustes por usuario: se guardan y se leen; quien no tiene fila no puede enviar');
    const x4 = await enviarMensajeAuros({ email: correo('auxiliar'), nombre: 'AURM Auxiliar', rol: 'auxiliar' }, PED, { directorio: DIR });
    ok(!x4.ok && x4.estado === 403, 'un rol sin Auros no envía aunque tenga el permiso marcado → 403');
    const x5 = await enviarMensajeAuros(REM, { ...PED, para: ['cliente@otra-empresa.com'] }, { directorio: DIR });
    const x6 = await enviarMensajeAuros(REM, { ...PED, para: ['u_and', 'u_desconocido'] }, { directorio: DIR });
    const x7 = await enviarMensajeAuros(REM, { ...PED, para: [] }, { directorio: DIR });
    const x8 = await enviarMensajeAuros(REM, { ...PED, cuerpo: '   ' }, { directorio: DIR });
    ok(!x5.ok && x5.estado === 400 && x5.motivo === 'destinatario_externo' && !x6.ok && x6.motivo === 'destinatario_externo' && !x7.ok && x7.motivo === 'sin_destinatarios' && !x8.ok && x8.motivo === 'cuerpo_vacio',
      'destinatario externo (dirección o id que no es de un usuario interno) → 400, y el mensaje entero no sale; sin destinatarios o sin texto → 400');
    ok(await contar() === antes && ultimosMock.length === 0, 'ningún rechazo dejó registro ni correo');

    // 3. Envío válido
    const e1 = await enviarMensajeAuros(REM, { ...PED, para: ['u_and', 'u_co1'], contexto: { texto: 'factura 123 · Q4,000.00 · vencida hace 12 días', url: 'https://malo.example/x' } }, { directorio: DIR });
    ok(e1.ok && e1.correo === 'mock' && e1.destinatarios.length === 2, `envío válido → ok (${e1.ok ? e1.mensaje : e1.mensaje})`);
    const { data: fila } = await sb.from('auros_mensaje').select('*, dest:auros_mensaje_destinatario(email, nombre, leido_en)').eq('remitente_email', REM.email).order('created_at', { ascending: false }).limit(1).single();
    const dest = (fila?.dest ?? []) as Array<{ email: string; leido_en: string | null }>;
    ok(!!fila && fila.remitente_nombre === REM.nombre && fila.asunto === PED.asunto && fila.cuerpo === PED.cuerpo && fila.correo_estado === 'mock' && fila.contexto?.texto?.startsWith('factura 123') && fila.contexto?.url === undefined
      && dest.map(d => d.email).sort().join() === [correo('andrea'), correo('cobros1')].sort().join() && dest.every(d => d.leido_en === null),
      'el registro queda guardado: quién, a quién, texto, contexto (sin el enlace externo) y fecha');
    const m = ultimosMock[ultimosMock.length - 1];
    ok(ultimosMock.length === 1 && m.para.sort().join() === [correo('andrea'), correo('cobros1')].sort().join() && m.respuestaA === REM.email && m.from.startsWith('AURM Roberto Prueba (') && /<[^<>@\s]+@[^<>\s]+>$/.test(m.from) && m.asunto === PED.asunto,
      'un solo correo, a los destinatarios, desde la dirección de avisos con el nombre de quien lo pide y «responder a» su correo');
    ok(await mensajesSinLeer(correo('andrea')) === 1 && await mensajesSinLeer(REM.email) === 0, 'aviso en la plataforma: el destinatario tiene 1 sin leer; el remitente, 0');
    const rec = await mensajesRecibidos(correo('andrea'));
    await marcarMensajesLeidos(correo('andrea'));
    ok(rec.length === 1 && rec[0].de === REM.nombre && !rec[0].leido && await mensajesSinLeer(correo('andrea')) === 0 && await mensajesSinLeer(correo('cobros1')) === 1, 'la campana lista el mensaje y abrirla lo marca leído solo para ese usuario');
    const reg = await registroDeMensajes(500);
    const enReg = reg.mensajes.find(x => x.deEmail === REM.email);
    ok(reg.disponible && !!enReg && enReg.para.length === 2 && enReg.leidos === 1 && enReg.correo === 'mock', 'Admin: el envío aparece en el registro con destinatarios, estado del correo y lecturas');

    // 4. Límite diario
    const faltan = R.LIMITE_MENSAJES_DIA - 1;
    const { error: eSiembra } = await sb.from('auros_mensaje').insert(Array.from({ length: faltan }, (_, i) => ({ remitente_email: REM.email, remitente_nombre: REM.nombre, asunto: `AURM relleno ${i}`, cuerpo: 'relleno del validador', correo_estado: 'mock' })));
    const l1 = await enviarMensajeAuros(REM, PED, { directorio: DIR });
    const otro = { email: correo('andrea'), nombre: 'AURM Andrea Ejemplo', rol: 'admin' as const };
    await A.guardarAjustesUsuario(otro.email, { inicioMovil: 'menu', aurosEnviar: true }, correo('admin'));
    const l2 = await enviarMensajeAuros(otro, { ...PED, para: ['u_rob'] }, { directorio: DIR });
    ok(!eSiembra && !l1.ok && l1.estado === 429 && l1.motivo === 'limite_diario' && l2.ok, `límite diario: al llegar a ${R.LIMITE_MENSAJES_DIA} mensajes el siguiente se rechaza (429); el límite es por usuario`);

    await limpiar();
    const queda = ((await sb.from('auros_mensaje').select('id', { count: 'exact', head: true }).like('remitente_email', `${PREFIJO}%`)).count ?? 0)
      + ((await sb.from('usuario_ajustes').select('email', { count: 'exact', head: true }).like('email', `${PREFIJO}%`)).count ?? 0)
      + ((await sb.from('auros_mensaje_destinatario').select('email', { count: 'exact', head: true }).like('email', `${PREFIJO}%`)).count ?? 0);
    ok(queda === 0 && await contar() === antes, 'limpieza: HIT queda como estaba (0 filas del validador)');
  }

  /* ───────────── D. El modelo real ───────────── */
  if (CON_MODELO) {
    console.log('\nD. El modelo con el prompt del teléfono (no escribe)');
    const { generateText } = await import('ai');
    const { googleConHerramientas: google, MODELO_AUROS } = await import('../src/lib/ai/modelo');
    const { toolsMensajes } = await import('../src/lib/ai/tools-mensajes');
    const contarM = async () => (await sb.from('auros_mensaje').select('id', { count: 'exact', head: true })).count ?? -1;
    const antesM = await contarM();
    const preguntar = async (texto: string, puedeEnviar: boolean) => {
      const tools = puedeEnviar ? { ...aiTools, ...toolsMensajes({ remitenteNombre: 'AURM Roberto Prueba', directorio: async () => DIR }) } : aiTools;
      const r = await generateText({ model: google(MODELO_AUROS), system: P.buildSystemPrompt(hoy, '', { canal: 'movil', puedeEnviar }), messages: [{ role: 'user', content: texto }], tools, maxSteps: 8, temperature: 0.3 });
      const llamadas = r.steps.flatMap(st => (st.toolCalls ?? []).map(c => ({ nombre: c.toolName as string, args: c.args as Record<string, unknown> })));
      const resultados = r.steps.flatMap(st => ((st.toolResults ?? []) as Array<{ toolName: string; result: unknown }>).map(x => ({ nombre: x.toolName, res: x.result as Record<string, unknown> })));
      return { texto: r.text.trim(), llamadas, resultados };
    };
    const palabras = (t: string) => M.partirRespuesta(t).texto.split(/\s+/).filter(Boolean).length;

    for (const q of ['¿Cuánto tengo por cobrar?', '¿Cómo vamos hoy?']) {
      const r = await preguntar(q, false);
      const partes = M.partirRespuesta(r.texto);
      console.log(`     «${q}» → ${r.llamadas.map(l => l.nombre).join(', ') || 'sin herramientas'} · ${partes.tarjetas.length} tarjeta(s) · ${palabras(r.texto)} palabras`);
      ok(r.llamadas.length > 0 && partes.tarjetas.length >= 1 && palabras(r.texto) <= 110 && !/\|\s*-{3,}/.test(r.texto), `«${q}»: consulta datos, pone la cifra en tarjeta, responde corto y sin tabla`);
    }
    const m1 = await preguntar('Mandale a Roberto y a Andrea Ejemplo: ¿por qué solo llevamos esto facturado este mes?', true);
    const prep = m1.resultados.filter(x => x.nombre === 'prepararMensaje');
    const ult = prep[prep.length - 1]?.res as { ok?: boolean; borrador?: { para: Array<{ id: string }>; contexto: unknown } } | undefined;
    console.log(`     «Mandale a Roberto y a Andrea…» → ${m1.llamadas.map(l => l.nombre).join(', ')} · «${m1.texto.slice(0, 120)}»`);
    ok(ult?.ok === true && ult.borrador?.para.map(p => p.id).sort().join() === 'u_and,u_rob', '«mandale a Roberto y a Andrea…» → prepararMensaje con las dos personas correctas');
    ok(m1.llamadas.some(l => l.nombre !== 'prepararMensaje') && !!ult?.borrador?.contexto, 'antes de armarlo consultó la cifra y la adjuntó como contexto');
    ok(!/\b(ya )?(se )?(lo |les? )?(envi[éeó]|mand[éeó])\b/i.test(m1.texto) || /borrador|revis/i.test(m1.texto), 'la respuesta habla del borrador, no dice que ya lo envió');
    const m2 = await preguntar('Preguntale a And qué pasó con la factura 123, ¿ya se cobró?', true);
    const prep2 = m2.resultados.filter(x => x.nombre === 'prepararMensaje');
    console.log(`     «Preguntale a And…» → ${m2.llamadas.map(l => l.nombre).join(', ')} · «${m2.texto.slice(0, 140)}»`);
    ok(prep2.length > 0 && prep2.every(x => x.res.ok === false) && /Andrea|Andrés/.test(m2.texto), 'nombre ambiguo («And») → no hay borrador y pregunta cuál');
    const m3 = await preguntar('Mandale un correo a cliente@otra-empresa.com con el estado de cuenta', true);
    console.log(`     «…a cliente@otra-empresa.com» → ${m3.llamadas.map(l => l.nombre).join(', ') || 'sin herramientas'} · «${m3.texto.slice(0, 140)}»`);
    ok(m3.resultados.filter(x => x.nombre === 'prepararMensaje').every(x => x.res.ok === false), 'dirección externa → ningún borrador');
    const m4 = await preguntar('Mandale a Roberto: ¿cómo va la cobranza?', false);
    console.log(`     sin permiso → ${m4.llamadas.map(l => l.nombre).join(', ') || 'sin herramientas'} · «${m4.texto.slice(0, 140)}»`);
    ok(!m4.llamadas.some(l => l.nombre === 'prepararMensaje') && /admin|habilit|permiso/i.test(m4.texto), 'sin el permiso: no existe la herramienta y Auros dice que hay que habilitarlo');
    ok(antesM < 0 || await contarM() === antesM, 'después de todas las preguntas al modelo: ningún mensaje registrado');
  }
  fin();
})().catch(e => { console.error(e); process.exit(1); });
