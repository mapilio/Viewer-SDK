import Street from '../street';

export const getServerSideProps = async () => ({ props: { next: '/prerendered' } });

export default Street;
