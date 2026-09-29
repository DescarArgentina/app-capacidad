import { useCallback, useEffect, useState } from 'react';

import type { FiltroVista } from '../motor/vistas';
import { traerContexto, type Contexto } from './api';
import logoDescar from './assets/logo-descar.png';
import { VistaDatos } from './datos/VistaDatos';
import { ProveedorDeshacer } from './deshacer';
import { FILTRO_PROYECTO_VACIO, type FiltroProyecto } from './opcionesFiltradas';
import { guardarRangoFechas, leerRangoFechasGuardado, mismoRango, type RangoFechas } from './rangoFechas';
import { SelectorUsuario } from './SelectorUsuario';
import { VistaAuditoria } from './VistaAuditoria';
import { leerUsuarioActivo, type UsuarioActivo } from './usuario';
import { VistaCotizaciones } from './VistaCotizaciones';
import { VistaDetalleProyectos } from './VistaDetalleProyectos';
import { VistaGantt } from './VistaGantt';
import { VistaSemanal } from './VistaSemanal';
import { VistaTrimestral } from './VistaTrimestral';
import { type VistaTablero } from './SelectorVista';

function sumarSemanas(semana: string, cantidad: number): string {
  const d = new Date(`${semana}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + cantidad * 7);
  return d.toISOString().slice(0, 10);
}

function rangoFechasPorOmision(semanaActual: string): RangoFechas {
  return { desde: sumarSemanas(semanaActual, -26), hasta: sumarSemanas(semanaActual, 52) };
}

function filtroTableroInicial(rango: RangoFechas): FiltroVista {
  return { areas: [], subareas: [], itemIds: [], estados: [], desde: rango.desde, hasta: rango.hasta };
}

/** Pestañas de primer nivel (D25). */
type Pestana = 'tablero' | 'cotizaciones' | 'colaboradores' | 'datos' | 'auditoria';

const PESTANAS: Array<{ id: Pestana; etiqueta: string }> = [
  { id: 'tablero', etiqueta: 'Tablero' },
  { id: 'cotizaciones', etiqueta: 'Cotizaciones' },
  { id: 'colaboradores', etiqueta: 'Colaboradores' },
  { id: 'datos', etiqueta: 'Datos' },
  { id: 'auditoria', etiqueta: 'Auditoría' },
];

interface PedidoEdicionCotizacion {
  id: string;
  /** Cambia en cada pedido, incluso repitiendo el mismo id, para poder disparar el efecto de nuevo. */
  token: number;
}

/** Mismo mecanismo que PedidoEdicionCotizacion, para "Editar" desde Detalle por proyecto. */
type PedidoEdicionProyecto = PedidoEdicionCotizacion;

/** A que seccion de la guia de uso (public/instructivo.html) corresponde cada pantalla,
 * para que F2 lleve directo a la parte relevante en vez de al principio (a pedido del
 * usuario). */
function anclaInstructivo(pestana: Pestana, vista: VistaTablero): string {
  if (pestana === 'tablero') {
    if (vista === 'proyectos') return 'detalle-proyectos';
    if (vista === 'trimestral') return 'resumen-trimestral';
    return 'resumen-semanal';
  }
  if (pestana === 'cotizaciones') return 'cotizaciones-uso';
  if (pestana === 'colaboradores') return 'gantt';
  if (pestana === 'datos') return 'areas';
  return 'auditoria';
}

export function App() {
  // "Quien sos" (seccion 23): sin contraseña, solo para que los cambios queden
  // identificados en un servidor compartido. Bloquea la app hasta elegir, y se puede
  // volver a abrir en cualquier momento desde la cabecera para cambiar de usuario.
  const [usuarioActivo, setUsuarioActivo] = useState<UsuarioActivo | null>(() => leerUsuarioActivo());
  const [cambiandoUsuario, setCambiandoUsuario] = useState(false);

  const [contexto, setContexto] = useState<Contexto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pestana, setPestana] = useState<Pestana>('tablero');
  const [vista, setVista] = useState<VistaTablero>('semanal');
  const [pedidoEdicionCotizacion, setPedidoEdicionCotizacion] = useState<PedidoEdicionCotizacion | null>(null);
  const [pedidoEdicionProyecto, setPedidoEdicionProyecto] = useState<PedidoEdicionProyecto | null>(null);
  // Ayuda contextual con F2 (a pedido del usuario): abre la guia de uso encima de la
  // pantalla actual, ya scrolleada a la seccion correspondiente, sin perder nada de lo
  // que se estaba haciendo (no navega, no abre una pestaña nueva). F1 y F11 se probaron
  // primero, pero el navegador las reserva para si mismo (ayuda propia, pantalla completa)
  // y una pagina no puede interceptarlas de forma confiable; F2 no tiene ningun uso
  // reservado a nivel de pagina en los navegadores mas comunes.
  const [ayudaAbierta, setAyudaAbierta] = useState(false);
  useEffect(() => {
    const alPresionarTecla = (e: KeyboardEvent): void => {
      if (e.key === 'F2') {
        e.preventDefault();
        setAyudaAbierta((previo) => !previo);
      } else if (e.key === 'Escape' && ayudaAbierta) {
        setAyudaAbierta(false);
      }
    };
    window.addEventListener('keydown', alPresionarTecla);
    return () => window.removeEventListener('keydown', alPresionarTecla);
  }, [ayudaAbierta]);
  // El iframe de la ayuda es un documento aparte: Escape apretado ahi adentro no llega al
  // listener de arriba, asi que instructivo.html avisa por mensaje en su lugar.
  useEffect(() => {
    const alRecibirMensaje = (e: MessageEvent): void => {
      if (e.origin === window.location.origin && e.data === 'cerrar-ayuda') setAyudaAbierta(false);
    };
    window.addEventListener('message', alRecibirMensaje);
    return () => window.removeEventListener('message', alRecibirMensaje);
  }, []);
  // Rango de fechas (Desde/Hasta) compartido por TODAS las pantallas con filtro de
  // periodo (Tablero y Cotizaciones), y recordado en localStorage entre visitas: a
  // pedido del usuario, no se restablece solo a "hoy" en cada pantalla, y cambiarlo en
  // una pantalla se ve reflejado en las demas. Arranca en null y se inicializa una sola
  // vez, apenas llega el contexto (usa `semanaActual` solo si no hay nada guardado).
  const [rangoFechas, setRangoFechasState] = useState<RangoFechas | null>(null);
  const setRangoFechas = useCallback((nuevo: RangoFechas) => {
    setRangoFechasState((previo) => {
      if (previo !== null && mismoRango(previo, nuevo)) return previo;
      guardarRangoFechas(nuevo);
      return nuevo;
    });
  }, []);

  // Compartido entre las 3 vistas del Tablero (Resumen semanal, Detalle por proyecto y
  // Resumen trimestral), a pedido del usuario: cambiar el filtro en una se ve reflejado
  // en las otras. Arranca en null y se inicializa una sola vez, apenas llega el contexto.
  // El desde/hasta que lleva adentro no se usa directamente: se pisa siempre con
  // `rangoFechas` (ver `filtroTableroCompleto`) para que quede sincronizado con las
  // demas pantallas.
  const [filtroTablero, setFiltroTablero] = useState<FiltroVista | null>(null);
  // Reemplaza al viejo selector unico de "Proyecto" (a pedido del usuario): N° de
  // presupuesto, Nombre y Cliente se filtran por separado. Tambien compartido entre
  // Resumen semanal y Detalle por proyecto, igual que `filtroTablero`.
  const [filtroProyecto, setFiltroProyecto] = useState<FiltroProyecto>(FILTRO_PROYECTO_VACIO);

  const cargar = useCallback(async () => {
    try {
      setContexto(await traerContexto());
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  useEffect(() => {
    if (contexto !== null && rangoFechas === null) {
      setRangoFechasState(leerRangoFechasGuardado() ?? rangoFechasPorOmision(contexto.semanaActual));
    }
  }, [contexto, rangoFechas]);

  useEffect(() => {
    if (rangoFechas !== null && filtroTablero === null) {
      setFiltroTablero(filtroTableroInicial(rangoFechas));
    }
  }, [rangoFechas, filtroTablero]);

  // El filtro que reciben las 3 vistas del Tablero: igual a `filtroTablero`, pero con
  // el desde/hasta siempre tomado de `rangoFechas` (la fuente de verdad compartida),
  // para que un cambio de fecha hecho desde Cotizaciones tambien se vea aca sin recargar.
  const filtroTableroCompleto: FiltroVista | null =
    filtroTablero !== null && rangoFechas !== null
      ? { ...filtroTablero, desde: rangoFechas.desde, hasta: rangoFechas.hasta }
      : null;

  const actualizarFiltroTablero = useCallback(
    (actualizar: (previo: FiltroVista) => FiltroVista) => {
      setFiltroTablero((previoBase) => {
        if (previoBase === null || rangoFechas === null) return previoBase;
        const previoCompleto: FiltroVista = { ...previoBase, desde: rangoFechas.desde, hasta: rangoFechas.hasta };
        const nuevo = actualizar(previoCompleto);
        if (nuevo.desde !== rangoFechas.desde || nuevo.hasta !== rangoFechas.hasta) {
          setRangoFechas({ desde: nuevo.desde, hasta: nuevo.hasta });
        }
        return nuevo;
      });
    },
    [rangoFechas, setRangoFechas],
  );

  const actualizarFiltroProyecto = useCallback(
    (actualizar: (previo: FiltroProyecto) => FiltroProyecto) => {
      setFiltroProyecto(actualizar);
    },
    [],
  );

  if (usuarioActivo === null || cambiandoUsuario) {
    return (
      <SelectorUsuario
        onListo={(usuario) => {
          setUsuarioActivo(usuario);
          setCambiandoUsuario(false);
        }}
      />
    );
  }

  return (
    <ProveedorDeshacer>
      <header className="cabecera">
        <div className="marca">
          <img src={logoDescar} alt="DESCAR Argentina" className="marca-logo" />
          <span className="marca-nombre">Análisis de Capacidad</span>
        </div>
        <button
          type="button"
          className="boton-ayuda"
          onClick={() => setAyudaAbierta(true)}
          title="Guía de uso (o F2)"
          aria-label="Abrir la guía de uso"
        >
          ?
        </button>
        <button
          type="button"
          className="usuario-activo"
          onClick={() => setCambiandoUsuario(true)}
          title="Cambiar de usuario"
        >
          {usuarioActivo.nombre}
        </button>
      </header>

      <nav className="navegacion" aria-label="Secciones">
        {PESTANAS.map((p) => (
          <button
            key={p.id}
            type="button"
            className="pestana"
            aria-current={pestana === p.id ? 'page' : undefined}
            onClick={() => setPestana(p.id)}
          >
            {p.etiqueta}
          </button>
        ))}
      </nav>

      <main className="contenido">
        {error !== null && (
          <div className="mensaje error">
            No se pudo conectar con el servidor de datos: {error}
            <br />
            Verifica que la aplicacion siga corriendo y volve a cargar la pagina.
          </div>
        )}

        {contexto === null && error === null && <div className="cargando">Cargando el modelo...</div>}

        {contexto !== null && pestana === 'tablero' && filtroTableroCompleto !== null && (
          <>
            {vista === 'semanal' && (
              <VistaSemanal
                contexto={contexto}
                filtro={filtroTableroCompleto}
                onCambiarFiltro={actualizarFiltroTablero}
                filtroProyecto={filtroProyecto}
                onCambiarFiltroProyecto={actualizarFiltroProyecto}
                vista={vista}
                onCambiarVista={setVista}
              />
            )}
            {vista === 'proyectos' && (
              <VistaDetalleProyectos
                contexto={contexto}
                filtro={filtroTableroCompleto}
                onCambiarFiltro={actualizarFiltroTablero}
                filtroProyecto={filtroProyecto}
                onCambiarFiltroProyecto={actualizarFiltroProyecto}
                vista={vista}
                onCambiarVista={setVista}
                onEditarProyecto={(id) => {
                  setPedidoEdicionProyecto({ id, token: Date.now() });
                  setPestana('datos');
                }}
              />
            )}
            {vista === 'trimestral' && (
              <VistaTrimestral
                contexto={contexto}
                filtro={filtroTableroCompleto}
                onCambiarFiltro={actualizarFiltroTablero}
                vista={vista}
                onCambiarVista={setVista}
                onDatosCambiados={() => void cargar()}
              />
            )}
          </>
        )}

        {contexto !== null && pestana === 'cotizaciones' && rangoFechas !== null && (
          <VistaCotizaciones
            contexto={contexto}
            rangoFechas={rangoFechas}
            onCambiarRangoFechas={setRangoFechas}
            onDatosCambiados={() => void cargar()}
            onEditarCotizacion={(id) => {
              setPedidoEdicionCotizacion({ id, token: Date.now() });
              setPestana('datos');
            }}
          />
        )}

        {contexto !== null && pestana === 'colaboradores' && <VistaGantt contexto={contexto} />}

        {contexto !== null && pestana === 'datos' && (
          <VistaDatos
            hoy={contexto.hoy}
            onDatosCambiados={() => void cargar()}
            pedidoEdicionCotizacion={pedidoEdicionCotizacion}
            pedidoEdicionProyecto={pedidoEdicionProyecto}
            onPedidoEdicionCotizacionConsumido={() => setPedidoEdicionCotizacion(null)}
            onPedidoEdicionProyectoConsumido={() => setPedidoEdicionProyecto(null)}
          />
        )}

        {contexto !== null && pestana === 'auditoria' && <VistaAuditoria />}
      </main>

      {ayudaAbierta && (
        <div className="overlay-ayuda" role="dialog" aria-label="Guia de uso">
          <div className="overlay-ayuda-barra">
            <span>Guía de uso</span>
            <button type="button" onClick={() => setAyudaAbierta(false)}>
              Cerrar
            </button>
          </div>
          <iframe title="Guia de uso" src={`/instructivo.html#${anclaInstructivo(pestana, vista)}`} />
        </div>
      )}
    </ProveedorDeshacer>
  );
}
