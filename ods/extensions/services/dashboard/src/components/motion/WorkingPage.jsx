import Working from './Working'

/** The one way a page or side panel says it is opening. */
export default function WorkingPage({ children }) {
  return <div className="p-8 flex items-center justify-center h-64"><Working>{children}</Working></div>
}
