import { useCallback, useEffect, useState } from 'react';

import type { FiltroVista } from '../motor/vistas';
import { traerContexto, type Contexto } from './api';
import logoDescar from './assets/logo-descar.png';
import { VistaDatos } from './datos/VistaDatos';
import { SelectorUsuario } from './SelectorUsuario';
import { VistaAuditoria } from './VistaAuditoria';
import { leerUsuarioActivo, type UsuarioActivo } from './usuario';
import { VistaCotizaciones } from './VistaCotizaciones';
import { VistaDetalleProyectos } from './VistaDetalleProyectos';
import { VistaGantt } from './VistaGantt';
import { VistaSemanal } from './VistaSemanal';
import { VistaTrimestral } from './VistaTrimestral';

function sumarSemanas(semana: string, cantidad: number): string {
  const d = new Date(`${semana}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + cantidad * 7);
  return d.toISOString().slice(0, 10);
}

function filtroTableroInicial(semanaActual: string): FiltroVista {
  return {
    areas: [],
    subareas: [],
    itemIds: [],
    estados: [],
    desde: sumarSemanas(semanaActual, -26),
    hasta: sumarSemanas(semanaActual, 52),
  };
}

/** Pestañas de primer nivel (D25). */
type Pestana = 'tablero' | 'cotizaciones' | 'colaboradores' | 'datos' | 'auditoria';

/** Vistas dentro de la pestaña Tablero. */
type VistaTablero = 'semanal' | 'proyectos' | 'trimestral';

const PESTANAS: Array<{ id: Pestana; etiqueta: string }> = [
  { id: 'tablero', etiqueta: 'Tablero' },
  { id: 'cotizaciones', etiqueta: 'Cotizaciones' },
  { id: 'colaboradores', etiqueta: 'Colaboradores' },
  { id: 'datos', etiqueta: 'Datos' },
  { id: 'auditoria', etiqueta: 'Auditoría' },
];

const VISTAS_TABLERO: Array<{ id: VistaTablero; etiqueta: string }> = [
  { id: 'semanal', etiqueta: 'Resumen semanal' },
  { id: 'proyectos', etiqueta: 'Detalle por proyecto' },
  { id: 'trimestral', etiqueta: 'Resumen trimestral' },
];

interface PedidoEdicionCotizacion {
  id: string;
  /** Cambia en cada pedido, incluso repitiendo el mismo id, para poder disparar el efecto de nuevo. */
  token: number;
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
  // Compartido entre las 3 vistas del Tablero (Resumen semanal, Detalle por proyecto y
  // Resumen trimestral), a pedido del usuario: cambiar el filtro en una se ve reflejado
  // en las otras. Arranca en null y se inicializa una sola vez, apenas llega el contexto
  // (necesita `semanaActual` para calcular el rango de fechas por omision).
  const [filtroTablero, setFiltroTablero] = useState<FiltroVista | null>(null);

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
    if (contexto !== null && filtroTablero === null) {
      setFiltroTablero(filtroTableroInicial(contexto.semanaActual));
    }
  }, [contexto, filtroTablero]);

  const actualizarFiltroTablero = useCallback((actualizar: (previo: FiltroVista) => FiltroVista) => {
    setFiltroTablero((previo) => (previo === null ? previo : actualizar(previo)));
  }, []);

  const alCambiarParametros = useCallback((objetivoHorasSemana: number) => {
    setContexto((previo) =>
      previo === null
        ? previo
        : { ...previo, parametros: { ...previo.parametros, objetivoHorasSemana } },
    );
  }, []);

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
    <>
      <header className="cabecera">
        <div className="marca">
          <img src={logoDescar} alt="DESCAR Argentina" className="marca-logo" />
          <span className="marca-nombre">Análisis de Capacidad</span>
        </div>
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

        {contexto !== null && pestana === 'tablero' && filtroTablero !== null && (
          <>
            <section className="panel">
              <div className="cuerpo barra-vista">
                <div className="campo" style={{ minWidth: 0 }}>
                  <label>Vista</label>
                  <div className="segmentado">
                    {VISTAS_TABLERO.map((v) => (
                      <button
                        key={v.id}
                        type="button"
                        aria-pressed={vista === v.id}
                        onClick={() => setVista(v.id)}
                      >
                        {v.etiqueta}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </section>

            {vista === 'semanal' && (
              <VistaSemanal
                contexto={contexto}
                onParametrosCambiados={alCambiarParametros}
                filtro={filtroTablero}
                onCambiarFiltro={actualizarFiltroTablero}
              />
            )}
            {vista === 'proyectos' && (
              <VistaDetalleProyectos
                contexto={contexto}
                filtro={filtroTablero}
                onCambiarFiltro={actualizarFiltroTablero}
              />
            )}
            {vista === 'trimestral' && (
              <VistaTrimestral
                contexto={contexto}
                filtro={filtroTablero}
                onCambiarFiltro={actualizarFiltroTablero}
              />
            )}
          </>
        )}

        {contexto !== null && pestana === 'cotizaciones' && (
          <VistaCotizaciones
            contexto={contexto}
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
          />
        )}

        {contexto !== null && pestana === 'auditoria' && <VistaAuditoria />}
      </main>
    </>
  );
}
