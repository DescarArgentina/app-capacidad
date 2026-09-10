import { useCallback, useEffect, useState } from 'react';

import { traerContexto, type Contexto } from './api';
import { VistaDatos } from './datos/VistaDatos';
import { Pendiente } from './Pendiente';
import { VistaSemanal } from './VistaSemanal';

/** Pestañas de primer nivel (D25). */
type Pestana = 'tablero' | 'cotizaciones' | 'colaboradores' | 'datos';

/** Vistas dentro de la pestaña Tablero. */
type VistaTablero = 'semanal' | 'proyectos' | 'trimestral';

const PESTANAS: Array<{ id: Pestana; etiqueta: string }> = [
  { id: 'tablero', etiqueta: 'Tablero' },
  { id: 'cotizaciones', etiqueta: 'Cotizaciones' },
  { id: 'colaboradores', etiqueta: 'Colaboradores' },
  { id: 'datos', etiqueta: 'Datos' },
];

const VISTAS_TABLERO: Array<{ id: VistaTablero; etiqueta: string }> = [
  { id: 'semanal', etiqueta: 'Resumen semanal' },
  { id: 'proyectos', etiqueta: 'Detalle por proyecto' },
  { id: 'trimestral', etiqueta: 'Resumen trimestral' },
];

export function App() {
  const [contexto, setContexto] = useState<Contexto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pestana, setPestana] = useState<Pestana>('tablero');
  const [vista, setVista] = useState<VistaTablero>('semanal');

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

  const alCambiarParametros = useCallback((porcentaje: number) => {
    setContexto((previo) =>
      previo === null
        ? previo
        : {
            ...previo,
            parametros: { ...previo.parametros, puntoEquilibrioPorcentaje: porcentaje },
          },
    );
  }, []);

  return (
    <>
      <header className="cabecera">
        <h1>Capacidad y Cotizaciones</h1>
        {contexto !== null && (
          <span className="contexto">
            {contexto.resumen.colaboradores} colaboradores · {contexto.resumen.proyectos} proyectos ·{' '}
            {contexto.resumen.cotizaciones} cotizaciones · semana en curso {contexto.semanaActual}
          </span>
        )}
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

        {contexto !== null && pestana === 'tablero' && (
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
              <VistaSemanal contexto={contexto} onParametrosCambiados={alCambiarParametros} />
            )}
            {vista === 'proyectos' && (
              <Pendiente
                titulo="Detalle de horas por proyecto"
                seccion="Seccion 20.2"
                descripcion="Tabla por proyecto y panel auditable del factor estacional"
                contenido={[
                  'Por proyecto: area / subarea, horas ocupadas, semanas de atraso, fecha limite, fecha estimada de fin, indicador visual de si cumple la fecha limite, horas extra necesarias para cumplir y estado.',
                  'Panel del factor estacional calculado por area / subarea y periodo, mostrando el factor crudo, el n de semanas de historia y el k usado, para poder auditar el numero.',
                  'Los mismos filtros del resumen semanal, mas filtro por proyecto individual.',
                  'Con tus datos actuales esta vista muestra los 8 proyectos en curso que no llegarian a su fecha limite.',
                ]}
              />
            )}
            {vista === 'trimestral' && (
              <Pendiente
                titulo="Resumen trimestral"
                seccion="Seccion 20.5"
                descripcion="Horas ocupadas contra horas libres por trimestre o periodo fiscal"
                contenido={[
                  'Grafico de horas ocupadas vs. libres por trimestre.',
                  'Tarjeta del factor estacional del trimestre en curso y de las horas disponibles totales del periodo.',
                  'Filtros por anio fiscal y periodo.',
                ]}
              />
            )}
          </>
        )}

        {contexto !== null && pestana === 'cotizaciones' && (
          <Pendiente
            titulo="Cotizaciones"
            seccion="Secciones 13 a 17 y 20.3"
            descripcion="El modulo de proyectos potenciales completo"
            contenido={[
              'Lista de cotizaciones con casillas para tildar una o varias e incorporarlas al calculo; todo se recalcula solo al cambiar la seleccion (seccion 14).',
              'Vista comparativa capacidad actual vs. capacidad con las cotizaciones incorporadas, con las horas de cotizacion diferenciadas visualmente (secciones 16 y 20.3).',
              'Deficit potencial, cotizaciones con riesgo, fecha estimada de fin de cada una y si se cumpliria la fecha pedida por el cliente.',
              'Impacto por colaborador: ocupacion actual vs. proyectada, exacta por persona, con alerta de sobreasignacion (secciones 7.2 y 12).',
              'Impacto en las fechas de los proyectos reales: fecha de fin sin la cotizacion y con la cotizacion incorporada (seccion 11).',
              'Horas potenciales separadas de las horas esperadas ponderadas por probabilidad (seccion 15).',
              'Conversion de cotizacion a proyecto confirmado, copiando los datos ya cargados (seccion 13).',
            ]}
          />
        )}

        {contexto !== null && pestana === 'colaboradores' && (
          <Pendiente
            titulo="Detalle por colaborador"
            seccion="Seccion 20.4"
            descripcion="Linea de tiempo por persona"
            contenido={[
              'Gantt por colaborador: proyectos asignados y su rango de fechas, coloreados segun el estado del proyecto.',
              'Marcador de la semana en curso, para distinguir de un vistazo que parte de cada barra ya paso y que parte es planificacion futura.',
              'Filtros por area / subarea y por colaborador (seleccion multiple).',
              'Ocupacion proyectada junto a la real cuando hay una cotizacion seleccionada (seccion 12).',
            ]}
          />
        )}

        {contexto !== null && pestana === 'datos' && (
          <VistaDatos hoy={contexto.hoy} onDatosCambiados={() => void cargar()} />
        )}
      </main>
    </>
  );
}
