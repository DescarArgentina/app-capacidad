/**
 * Ids de registros que se recrearon al deshacer un borrado. El registro vuelve idéntico pero con un
 * id interno nuevo: las acciones de deshacer que ya estaban anotadas con el id viejo (por ejemplo,
 * deshacer una edición anterior de ese mismo registro) tienen que apuntar al nuevo.
 */
export class RegistroDeIdsRecreados {
  private readonly reemplazos = new Map<string, string>();

  /** Anota que el registro `viejo` ahora se llama `nuevo`. */
  reemplazar(viejo: string, nuevo: string): void {
    if (viejo !== nuevo) this.reemplazos.set(viejo, nuevo);
  }

  /** El id vigente del registro: sigue la cadena si se borró y recreó más de una vez. */
  actual(id: string): string {
    let vigente = id;
    const vistos = new Set<string>();
    while (this.reemplazos.has(vigente) && !vistos.has(vigente)) {
      vistos.add(vigente);
      vigente = this.reemplazos.get(vigente)!;
    }
    return vigente;
  }
}
